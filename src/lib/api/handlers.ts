import { withAction } from "@/lib/services/cost-tracker";
import { getAdminClient } from "@/lib/supabase/admin";
import { ExaService } from "@/lib/services/exa-service";
import { LinkedinService } from "@/lib/services/linkedin-service";
import { XService } from "@/lib/services/x-service";
import { WebExtractionService } from "@/lib/services/web-extraction-service";
import {
  findPeopleOnDomain,
  filterContactsByCompany,
  type CompanyContext,
  type CandidateContact,
} from "@/lib/services/contact-filter";
import {
  KNOWN_PATTERNS,
  splitName,
  applyPattern,
  mxCheck,
  getOrgPattern,
} from "@/lib/services/email-pattern";
import { executeSignal } from "@/lib/signals/executor";
import type { Signal } from "@/lib/types/signal";
import { parseLinkedInTitle } from "@/lib/utils";

/**
 * Stateless handlers powering the external API (`/api/v1/*`) and the MCP
 * server. Unlike the campaign-coupled route handlers under
 * src/app/api/{find-contacts,enrich,...}, these take a plain company/contact
 * descriptor and return plain JSON — no pre-existing Supabase rows, campaign
 * context, or RLS session required. That makes them safe to call from an
 * external CRM that only knows a domain or a LinkedIn URL.
 *
 * Each handler is wrapped in `withAction` so its Exa/Apify/Browserbase spend
 * is attributed in the `api_usage` table just like the in-app flows.
 */

// ── leads.search ───────────────────────────────────────────────────────────

export interface SearchLeadsInput {
  companyName: string;
  domain?: string | null;
  /** Target job titles to search LinkedIn for, e.g. ["VP Engineering", "CTO"]. */
  titles?: string[];
  /** Max LinkedIn searches to run (cost guard). Defaults to 5. */
  maxTitles?: number;
}

export interface LeadContact {
  name: string;
  title: string | null;
  linkedinUrl: string | null;
  email: string | null;
  source: "website" | "linkedin";
}

export async function searchLeads(
  input: SearchLeadsInput,
): Promise<{ companyName: string; contacts: LeadContact[] }> {
  const companyName = input.companyName.trim();
  if (!companyName) throw new Error("companyName is required");

  return withAction(`API: search leads — ${companyName}`, async () => {
    const domain = input.domain?.trim() || null;
    const seenLinkedIn = new Set<string>();
    const contacts: LeadContact[] = [];

    // ── Phase 1: company website team/about pages ─────────────────────────
    if (domain) {
      try {
        const domainPeople = await findPeopleOnDomain(domain, companyName);
        for (const dp of domainPeople) {
          if (dp.linkedinUrl) {
            if (seenLinkedIn.has(dp.linkedinUrl)) continue;
            seenLinkedIn.add(dp.linkedinUrl);
          }
          contacts.push({
            name: dp.name,
            title: dp.title,
            linkedinUrl: dp.linkedinUrl,
            email: dp.email,
            source: "website",
          });
        }
      } catch (err) {
        console.error("[api/searchLeads] domain scrape failed:", err);
      }
    }

    // ── Phase 2: LinkedIn search per target title, LLM-verified ───────────
    const titles = (input.titles ?? []).slice(0, input.maxTitles ?? 5);
    if (titles.length > 0) {
      const exa = new ExaService();
      const searchResults = await Promise.all(
        titles.map(async (title) => {
          const query = `"${companyName}" ${title} site:linkedin.com`;
          try {
            const result = await exa.search(query, {
              numResults: 3,
              category: "people",
              includeText: true,
            });
            return { title, results: result.results };
          } catch {
            return { title, results: [] };
          }
        }),
      );

      const seenUrls = new Set<string>();
      const candidates: Array<
        CandidateContact & { linkedinUrl: string | null }
      > = [];
      for (const search of searchResults) {
        for (const result of search.results) {
          if (seenUrls.has(result.url)) continue;
          seenUrls.add(result.url);
          const linkedinUrl = result.url.includes("linkedin.com")
            ? result.url
            : null;
          if (linkedinUrl && seenLinkedIn.has(linkedinUrl)) continue;
          const parsed = parseLinkedInTitle(result.title);
          candidates.push({
            name: parsed.name,
            title: parsed.title || search.title,
            linkedinUrl,
            rawHeadline: result.title,
          });
        }
      }

      if (candidates.length > 0) {
        const company: CompanyContext = {
          name: companyName,
          domain,
          industry: null,
          location: null,
          description: null,
        };
        const verified = await filterContactsByCompany(company, candidates);
        for (const v of verified) {
          const candidate = candidates[v.index];
          if (!candidate) continue;
          if (candidate.linkedinUrl) {
            if (seenLinkedIn.has(candidate.linkedinUrl)) continue;
            seenLinkedIn.add(candidate.linkedinUrl);
          }
          contacts.push({
            name: v.name,
            title: v.title,
            linkedinUrl: candidate.linkedinUrl,
            email: null,
            source: "linkedin",
          });
        }
      }
    }

    return { companyName, contacts };
  });
}

// ── leads.enrich ─────────────────────────────────────────────────────────

export interface EnrichContactInput {
  name: string;
  linkedinUrl?: string | null;
  twitterUrl?: string | null;
  companyName?: string | null;
  title?: string | null;
}

export async function enrichContact(
  input: EnrichContactInput,
): Promise<Record<string, unknown>> {
  const name = input.name.trim();
  if (!name) throw new Error("name is required");

  return withAction(`API: enrich contact — ${name}`, async () => {
    const enrichment: Record<string, unknown> = {};
    const errors: string[] = [];
    const jobs: Promise<void>[] = [];

    if (input.linkedinUrl) {
      jobs.push(
        (async () => {
          try {
            const linkedin = new LinkedinService();
            const r = await linkedin.scrapeProfile(input.linkedinUrl!);
            enrichment.linkedin = {
              profileInfo: r.profile ?? null,
              posts: r.posts.slice(0, 10),
            };
          } catch (err) {
            errors.push(`LinkedIn: ${msg(err)}`);
          }
        })(),
      );
    }

    if (input.twitterUrl) {
      jobs.push(
        (async () => {
          try {
            const x = new XService();
            const r = await x.enrichTwitterProfile(input.twitterUrl!);
            enrichment.twitter = {
              user: r.user,
              tweets: r.tweets.slice(0, 10),
            };
          } catch (err) {
            errors.push(`Twitter: ${msg(err)}`);
          }
        })(),
      );
    }

    const exa = new ExaService();
    const parts = [`"${name}"`];
    if (input.companyName) parts.push(`"${input.companyName}"`);
    if (input.title) parts.push(input.title);
    const base = parts.join(" ");

    const exaSearch = async (
      key: string,
      suffix: string,
      category?: "news",
    ) => {
      try {
        const r = await exa.search(`${base} ${suffix}`, {
          numResults: 3,
          includeText: true,
          ...(category ? { category } : {}),
        });
        enrichment[key] = r.results.map((x) => ({
          title: x.title,
          url: x.url,
          publishedDate: x.publishedDate,
          text: x.text?.slice(0, 500) ?? null,
        }));
      } catch (err) {
        errors.push(`${key}: ${msg(err)}`);
      }
    };

    jobs.push(exaSearch("news", "news announcement", "news"));
    jobs.push(exaSearch("articles", "article talk interview podcast"));
    jobs.push(exaSearch("background", "background bio profile"));

    await Promise.all(jobs);
    if (errors.length) enrichment.errors = errors;
    return { name, ...enrichment };
  });
}

// ── companies.enrich ───────────────────────────────────────────────────────

export interface EnrichCompanyInput {
  name: string;
  domain?: string | null;
}

export async function enrichCompany(
  input: EnrichCompanyInput,
): Promise<Record<string, unknown>> {
  const name = input.name.trim();
  if (!name) throw new Error("name is required");

  return withAction(`API: enrich company — ${name}`, async () => {
    const domain = input.domain?.trim() || null;
    const url = domain ? `https://${domain}` : null;
    const exa = new ExaService();
    const extractor = new WebExtractionService();
    const errors: string[] = [];

    const specific = domain ? `"${name}" ${domain}` : `"${name}"`;

    const [websiteResult, productResult, fundingResult, execResult] =
      await Promise.allSettled([
        url
          ? extractor.extract(url, { includeLinks: false })
          : Promise.resolve(null),
        exa.search(`${specific} products services`, {
          numResults: 5,
          includeText: true,
          ...(domain ? { includeDomains: [domain] } : {}),
        }),
        exa.search(`${specific} funding news announcement`, {
          numResults: 5,
          includeText: true,
          category: "news",
        }),
        exa.search(`${specific} executive leadership team changes`, {
          numResults: 5,
          includeText: true,
        }),
      ]);

    const out: Record<string, unknown> = { name, domain };

    if (websiteResult.status === "fulfilled" && websiteResult.value?.success) {
      const wd = websiteResult.value.data;
      out.website = {
        title: wd.title,
        description: wd.description,
        content: wd.content.slice(0, 3000),
        openGraph: wd.openGraph,
      };
    } else if (websiteResult.status === "rejected") {
      errors.push(`Website: ${msg(websiteResult.reason)}`);
    }

    const searches: Array<{ category: string; results: unknown[] }> = [];
    const labelled: Array<[string, PromiseSettledResult<unknown>]> = [
      ["product", productResult],
      ["funding", fundingResult],
      ["executive", execResult],
    ];
    for (const [category, result] of labelled) {
      if (result.status === "fulfilled") {
        const value = result.value as {
          results: Array<{
            title: string;
            url: string;
            publishedDate: string | null;
            text: string | null;
          }>;
        };
        searches.push({
          category,
          results: value.results.map((r) => ({
            title: r.title,
            url: r.url,
            publishedDate: r.publishedDate,
            text: r.text?.slice(0, 1000) ?? null,
          })),
        });
      } else {
        errors.push(`Search (${category}): ${msg(result.reason)}`);
      }
    }
    out.searches = searches;
    if (errors.length) out.errors = errors;
    return out;
  });
}

// ── email.find ─────────────────────────────────────────────────────────────

export interface FindEmailInput {
  name: string;
  domain: string;
}

export interface EmailCandidate {
  email: string;
  pattern: string;
  /** "learned" when derived from this org's observed pattern, else "guess". */
  source: "learned" | "guess";
}

export async function findEmail(input: FindEmailInput): Promise<{
  name: string;
  domain: string;
  mxValid: boolean;
  bestGuess: string | null;
  candidates: EmailCandidate[];
}> {
  const name = input.name.trim();
  const domain = input.domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (!name) throw new Error("name is required");
  if (!domain) throw new Error("domain is required");

  return withAction(`API: find email — ${name} @ ${domain}`, async () => {
    const { first, last } = splitName(name);
    const candidates: EmailCandidate[] = [];
    const seen = new Set<string>();

    // Prefer this org's learned pattern, if we've observed one before.
    try {
      const admin = getAdminClient();
      const { data: org } = await admin
        .from("organizations")
        .select("id")
        .eq("domain", domain)
        .maybeSingle();
      if (org?.id) {
        const learned = await getOrgPattern(admin, org.id);
        if (learned?.pattern) {
          const email = applyPattern(learned.pattern, first, last, domain);
          if (email && !seen.has(email)) {
            seen.add(email);
            candidates.push({
              email,
              pattern: learned.pattern,
              source: "learned",
            });
          }
        }
      }
    } catch (err) {
      console.error("[api/findEmail] learned-pattern lookup failed:", err);
    }

    // Then the standard guess patterns, in likelihood order.
    for (const pattern of KNOWN_PATTERNS) {
      const email = applyPattern(pattern, first, last, domain);
      if (email && !seen.has(email)) {
        seen.add(email);
        candidates.push({ email, pattern, source: "guess" });
      }
    }

    const mxValid = await mxCheck(domain);

    return {
      name,
      domain,
      mxValid,
      bestGuess: candidates[0]?.email ?? null,
      candidates,
    };
  });
}

// ── signals.list ─────────────────────────────────────────────────────────

export interface SignalSummary {
  slug: string;
  name: string;
  description: string;
  category: string;
  executionType: string;
}

export async function listSignals(): Promise<SignalSummary[]> {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("signals")
    .select("slug, name, description, category, execution_type")
    .or("is_public.eq.true,is_builtin.eq.true")
    .order("category", { ascending: true });

  if (error) throw new Error(`Failed to list signals: ${error.message}`);

  return (data ?? []).map((s) => ({
    slug: s.slug as string,
    name: s.name as string,
    description: (s.description as string) ?? "",
    category: (s.category as string) ?? "custom",
    executionType: (s.execution_type as string) ?? "",
  }));
}

// ── signals.run ────────────────────────────────────────────────────────────

export interface RunSignalInput {
  slug: string;
  companyName: string;
  domain?: string | null;
  organizationId?: string | null;
}

export async function runSignal(input: RunSignalInput) {
  const slug = input.slug.trim();
  if (!slug) throw new Error("slug is required");

  const admin = getAdminClient();
  const { data: signal, error } = await admin
    .from("signals")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();

  if (error) throw new Error(`Failed to load signal: ${error.message}`);
  if (!signal) throw new Error(`No signal found with slug "${slug}".`);

  return withAction(`API: run signal — ${slug} (${input.companyName})`, () =>
    executeSignal(signal as Signal, {
      name: input.companyName,
      domain: input.domain ?? undefined,
      organizationId: input.organizationId ?? undefined,
      useAdmin: true,
    }),
  );
}

// ── helpers ──────────────────────────────────────────────────────────────

function msg(err: unknown): string {
  return err instanceof Error ? err.message : "Unknown error";
}

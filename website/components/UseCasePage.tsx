import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import FinalCTA from "@/components/FinalCTA";
import { Button } from "@/components/ui/button";
import { JsonLd, breadcrumbLd, faqLd } from "@/components/JsonLd";
import { social } from "@/lib/social";
import { LINKS } from "@/lib/site";
import type { UseCase } from "@/lib/use-cases";

// Template for the keyword-cluster landing pages (lib/use-cases.ts): one H1,
// the three steps, the evidence, an FAQ (also as FAQPage JSON-LD) and links to
// the related pages so each page is reachable and passes authority on.

export function useCaseMetadata(uc: UseCase): Metadata {
  return {
    title: { absolute: `${uc.metaTitle} | TraceBug` },
    description: uc.metaDescription,
    alternates: { canonical: `/${uc.slug}` },
    ...social(uc.metaTitle, uc.metaDescription, { url: `https://tracebug.dev/${uc.slug}` }),
  };
}

export function UseCasePage({ uc }: { uc: UseCase }) {
  return (
    <main className="min-h-screen bg-background">
      <JsonLd data={[breadcrumbLd([{ name: uc.label, path: `/${uc.slug}` }]), faqLd(uc.faq)]} />
      <Navbar />
      <div className="pt-28 pb-20">
        <article className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="mb-6 font-mono text-[13px] text-text-subtle">
            <a href="/" className="hover:text-primary">TraceBug</a> <span aria-hidden="true">/</span> {uc.label}
          </nav>
          <h1 className="mb-4 text-h2 font-medium text-text-primary">{uc.h1}</h1>
          <p className="text-lg leading-relaxed text-text-muted">{uc.intro}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg" variant="gradient">
              <a href={LINKS.chrome} rel="noopener">
                Add to Chrome, free <ArrowRight size={14} />
              </a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={LINKS.firefox} rel="noopener">Get it for Firefox</a>
            </Button>
          </div>

          <h2 className="mb-4 mt-14 text-2xl font-semibold text-text-primary">How it works</h2>
          <ol className="space-y-4">
            {uc.steps.map((s, i) => (
              <li key={s.title} className="flex gap-4 rounded-xl border border-border bg-surface/50 p-4">
                <span className="font-mono text-primary">{i + 1}</span>
                <div>
                  <div className="font-semibold text-text-primary">{s.title}</div>
                  <p className="mt-1 text-[15px] leading-[1.7] text-text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>

          {uc.sections.map((sec) => (
            <section key={sec.h2}>
              <h2 className="mb-4 mt-12 text-2xl font-semibold text-text-primary">{sec.h2}</h2>
              {sec.paras?.map((p) => (
                <p key={p} className="mb-4 text-[15px] leading-[1.75] text-text-muted">{p}</p>
              ))}
              {sec.bullets && (
                <ul className="space-y-2">
                  {sec.bullets.map((b) => (
                    <li key={b} className="flex gap-2 text-[15px] leading-[1.7] text-text-muted">
                      <CheckCircle2 size={16} className="mt-1 shrink-0 text-emerald-500" />
                      {b}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          <div className="mt-10 flex items-start gap-3 rounded-2xl border border-border bg-surface/50 p-5">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-emerald-500" />
            <p className="text-[13.5px] leading-relaxed text-text-muted">
              <strong className="text-text-primary">Local-first.</strong> No TraceBug account for bug capture, no
              backend, no telemetry. Reports stay on your machine unless you send them. MIT open source.
            </p>
          </div>

          <h2 className="mb-4 mt-12 text-2xl font-semibold text-text-primary">Questions</h2>
          <dl className="space-y-5">
            {uc.faq.map((f) => (
              <div key={f.q}>
                <dt className="font-semibold text-text-primary">{f.q}</dt>
                <dd className="mt-1 text-[15px] leading-[1.7] text-text-muted">{f.a}</dd>
              </div>
            ))}
          </dl>

          <h2 className="mb-4 mt-12 text-2xl font-semibold text-text-primary">Related</h2>
          <ul className="space-y-2">
            {uc.related.map((r) => (
              <li key={r.href}>
                <a href={r.href} className="text-primary hover:underline">{r.label}</a>
              </li>
            ))}
          </ul>
        </article>
      </div>
      <FinalCTA />
      <Footer />
    </main>
  );
}

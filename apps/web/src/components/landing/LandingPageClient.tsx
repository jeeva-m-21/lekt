"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, Github, Menu, Minus, Plus, X } from "lucide-react";
import { fetchStats, getApiBaseUrl } from "@/lib/api";
import { LektMark } from "@/components/brand/LektMark";
import {
  InteractivePaperCard,
  type DisclosureMode,
  type PmrcTab,
} from "@/components/landing/InteractivePaperDemo";

const APK_RELEASE_URL = "https://github.com/jeeva-m-21/lekt/releases/latest";
const GITHUB_REPO_URL = "https://github.com/jeeva-m-21/lekt";

/* Palette: paper ground, obsidian ink, amber highlighter. Muted ink is
   #706A62 (≥ 4.6:1 on both paper tones, same token as the app). */
const INK = "text-[#121110]";
const INK_2 = "text-[#3D3934]";
const MUTED = "text-[#706A62]";
const LINE = "border-[#D9D2C4]";

/* ---------- small building blocks ---------- */

/** Amber highlighter swipe behind a few words of a heading. */
function Mark({ children }: { children: React.ReactNode }) {
  return (
    <mark className="bg-transparent bg-[linear-gradient(transparent_12%,rgba(229,169,60,0.55)_12%,rgba(229,169,60,0.55)_92%,transparent_92%)] px-[0.08em] text-inherit [box-decoration-break:clone] [-webkit-box-decoration-break:clone]">
      {children}
    </mark>
  );
}

/** Hairline box with small corner ticks. */
function Frame({
  children,
  className = "",
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const tick = "pointer-events-none absolute h-2 w-2 border-[#121110]";
  return (
    <div id={id} className={`relative border ${LINE} ${className}`}>
      <span aria-hidden className={`${tick} -left-px -top-px border-l border-t`} />
      <span aria-hidden className={`${tick} -right-px -top-px border-r border-t`} />
      <span aria-hidden className={`${tick} -bottom-px -left-px border-b border-l`} />
      <span aria-hidden className={`${tick} -bottom-px -right-px border-b border-r`} />
      {children}
    </div>
  );
}

function Kbd({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <kbd
      className={`ml-1 inline-flex h-5 min-w-5 [@media(pointer:coarse)]:hidden items-center justify-center border px-1 font-mono text-[11px] font-medium ${
        dark ? "border-[#4A4540] text-[#D6D1C7]" : "border-[#CFC7B8] text-[#706A62]"
      }`}
    >
      {children}
    </kbd>
  );
}

function PrimaryButton({ href, children, kbd }: { href: string; children: string; kbd: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-11 items-center gap-2 bg-[#121110] px-4 text-[14.5px] font-semibold text-[#F4F1EA] shadow-[0_1px_0_#000] transition-colors hover:bg-[#2A2724] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
    >
      {children}
      <Kbd dark>{kbd}</Kbd>
    </Link>
  );
}

function SecondaryButton({ href, children, kbd }: { href: string; children: string; kbd: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex h-11 items-center gap-2 border ${LINE} bg-[#FAF8F4] px-4 text-[14.5px] font-medium ${INK} transition-colors hover:border-[#121110] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]`}
    >
      {children}
      <Kbd>{kbd}</Kbd>
    </a>
  );
}

function SectionHeading({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: React.ReactNode;
  lead?: React.ReactNode;
}) {
  return (
    <div className="max-w-[680px]">
      <p className={`font-mono text-[12px] uppercase tracking-[0.12em] ${MUTED}`}>{eyebrow}</p>
      <h2 className={`mt-3 font-sans text-[clamp(30px,3.4vw,44px)] font-semibold leading-[1.1] tracking-[-0.03em] ${INK}`}>
        {title}
      </h2>
      {lead && <p className={`mt-4 text-[17px] leading-[1.6] ${INK_2}`}>{lead}</p>}
    </div>
  );
}

/* ---------- content ---------- */

const PRINCIPLES = [
  {
    label: "30-second hook",
    title: "Decide in one sentence",
    body: "Every paper opens with a single plain-English line about what changed. You know in a breath whether it's worth your attention.",
  },
  {
    label: "Same shape, every time",
    title: "Nothing to hunt for",
    body: "Problem, Method, Results, Caveats, in that order, on every card. Learn the layout once and stop searching each paper for the point.",
  },
  {
    label: "Depth on demand",
    title: "Short first, full text one tap away",
    body: "The compact version is the default. The original wording, with the math intact, opens only when you ask for it.",
  },
  {
    label: "Time cost up front",
    title: "Know what you're signing up for",
    body: "Each card shows the real read time from the paper's length and how long its audio brief runs. Pick what fits the next five minutes.",
  },
  {
    label: "Listen instead",
    title: "When reading feels like too much",
    body: "Each card has a short spoken brief. Play it on a walk, then decide whether the paper earns a proper read.",
  },
  {
    label: "Park it for later",
    title: "Lose the forty open tabs",
    body: "Save to your queue in one tap and come back when you have focus. The Android app keeps your queue offline.",
  },
];

const PIPELINE = [
  { step: "01", title: "Harvest", body: "arXiv, Hugging Face Daily Papers and Hacker News, every morning." },
  { step: "02", title: "Admit", body: "Keep papers that are significant and match what readers care about." },
  { step: "03", title: "Parse", body: "Full text from the paper's LaTeX, with equations kept as math." },
  { step: "04", title: "Write the card", body: "An LLM drafts the hook and the four sections, quoting its evidence." },
  { step: "05", title: "Check it", body: "Every quote and number is matched against the paper text." },
];

const WHY_ROWS: Array<[string, string]> = [
  ["Fast triage", "One sentence per paper, so a morning's research fits in a coffee break."],
  ["Predictable layout", "Four fixed sections on every card. No new structure to decode each time."],
  ["Checked against the paper", "Claims that can't be found in the paper text are sent back and rewritten, or the card falls back to the abstract."],
  ["Math kept intact", "Equations come from the LaTeX source and render as real math, not mangled PDF text."],
  ["Real time estimates", "Read time comes from the paper's word count; no made-up numbers."],
  ["Web and Android", "Read in the browser, or install the Android app for offline reading and audio."],
];

const FAQ: Array<{ q: string; a: React.ReactNode }> = [
  {
    q: "What does ADHD-friendly mean here?",
    a: "Lekt is designed around the things that make papers hard to start and easy to abandon: walls of text, no idea how long something will take, and losing your place. Every paper gets a one-sentence hook, the same four sections, an honest time estimate, an audio option and a save-for-later queue. It's a reading tool, not a medical one, and it works the same for anyone short on attention.",
  },
  {
    q: "Where do the papers come from?",
    a: "Every morning Lekt pulls new papers from arXiv, trending papers from Hugging Face Daily Papers and arXiv links discussed on Hacker News. An admission step keeps the ones with a strong track record or community signal that match what readers follow.",
  },
  {
    q: "Can I trust the summaries?",
    a: "Each card must quote the paper for its hook and every point, and every number has to appear in the text it cites. Cards that fail are re-written, and if they still fail the card falls back to the paper's own abstract. The original paper is always one tap away.",
  },
  {
    q: "Do I need an account?",
    a: "No. You can read the feed straight away. Signing in with Google keeps your saves, likes and focus streams across devices.",
  },
  {
    q: "Is there an iPhone app?",
    a: "Not yet. There's an Android app (APK on GitHub Releases) and the web app works on any phone browser.",
  },
];

/* ---------- page ---------- */

export function LandingPageClient() {
  const router = useRouter();
  const [disclosure, setDisclosure] = useState<DisclosureMode>("compact");
  const [activeTab, setActiveTab] = useState<PmrcTab>("problem");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paperCount, setPaperCount] = useState<number | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Wakes the free-tier API while the visitor reads, and gives the hero a real count.
  useEffect(() => {
    fetch(`${getApiBaseUrl()}/health`, { mode: "cors" }).catch(() => undefined);
    fetchStats().then((s) => s && setPaperCount(s.total_papers));
  }, []);

  // Keyboard shortcuts shown on the buttons: F opens the feed, A the Android app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === "f") router.push("/feed");
      else if (k === "a") window.open(APK_RELEASE_URL, "_blank", "noopener");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const navLinks = [
    { href: "#why", label: "Why Lekt" },
    { href: "#try", label: "Try a card" },
    { href: "#how", label: "How it works" },
    { href: "#faq", label: "FAQ" },
  ];

  return (
    <div className={`min-h-[100svh] bg-[#EFEBE3] ${INK} selection:bg-[#E5A93C]/40`}>
      {/* Faint grid on the page ground */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 opacity-[0.35] [background-image:linear-gradient(#DDD6C9_1px,transparent_1px),linear-gradient(90deg,#DDD6C9_1px,transparent_1px)] [background-size:32px_32px]"
      />

      {/* NAV */}
      <header className={`sticky top-0 z-40 border-b ${LINE} bg-[#F4F1EA]/90 backdrop-blur`}>
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center bg-[#121110]">
              <LektMark size={20} />
            </span>
            <span className="font-display text-[20px] font-medium tracking-[-0.02em]">Lekt</span>
          </Link>
          <nav aria-label="Primary" className={`hidden items-center gap-6 text-[14px] ${INK_2} md:flex`}>
            {navLinks.map((l) => (
              <a key={l.href} href={l.href} className="transition-colors hover:text-[#121110]">
                {l.label}
              </a>
            ))}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Source on GitHub"
              className={`inline-flex h-9 w-9 items-center justify-center border ${LINE} bg-[#FAF8F4] hover:border-[#121110]`}
            >
              <Github className="h-4 w-4" />
            </a>
            <Link
              href="/feed"
              className="inline-flex h-9 items-center gap-1.5 bg-[#121110] px-3.5 text-[13.5px] font-semibold text-[#F4F1EA] hover:bg-[#2A2724]"
            >
              Open the feed
              <Kbd dark>F</Kbd>
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className={`inline-flex h-11 w-11 items-center justify-center border ${LINE} bg-[#FAF8F4] md:hidden`}
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
        {mobileMenuOpen && (
          <div className={`border-t ${LINE} bg-[#FAF8F4] px-5 py-3 md:hidden`}>
            {navLinks.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 text-[16px]"
              >
                {l.label}
              </a>
            ))}
            <Link href="/feed" className="mt-2 flex h-11 items-center justify-center bg-[#121110] font-semibold text-[#F4F1EA]">
              Open the feed
            </Link>
          </div>
        )}
      </header>

      <main className="relative mx-auto max-w-[1120px] px-5">
        {/* HERO */}
        <section className="pt-10 sm:pt-14">
          <Frame className="bg-[#FAF8F4]">
            <div className={`flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-b ${LINE} px-4 py-3 text-[13.5px] ${MUTED}`}>
              {paperCount !== null && (
                <>
                  <span>
                    <strong className={`font-semibold ${INK}`}>{paperCount.toLocaleString()}</strong> papers in the feed
                  </span>
                  <span aria-hidden>·</span>
                </>
              )}
              <span>
                <strong className={`font-semibold ${INK}`}>1,300+</strong> papers screened each morning
              </span>
              <span aria-hidden>·</span>
              <span>
                Every card <strong className={`font-semibold ${INK}`}>checked against the paper</strong>
              </span>
            </div>

            <div className="px-5 pb-14 pt-14 text-center sm:px-10 sm:pt-20">
              <p className={`inline-flex items-center gap-2 border ${LINE} bg-[#F4F1EA] px-3 py-1 font-mono text-[12px] uppercase tracking-[0.1em] ${INK_2}`}>
                <span className="h-1.5 w-1.5 bg-[#E5A93C]" />
                An ADHD-friendly research feed
              </p>
              <h1 className="mx-auto mt-7 max-w-[860px] font-sans text-[clamp(40px,6.6vw,80px)] font-semibold leading-[1.02] tracking-[-0.045em]">
                Research papers, <Mark>sized for your attention.</Mark>
              </h1>
              <p className={`mx-auto mt-7 max-w-[620px] text-[18px] leading-[1.6] ${INK_2}`}>
                Lekt turns each day&apos;s most important AI papers into a one-sentence hook, four predictable
                sections and a short audio brief. Decide fast, go deep only when you want to, and never face a
                wall of text first.
              </p>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <PrimaryButton href="/feed" kbd="F">
                  Open today&apos;s feed
                </PrimaryButton>
                <SecondaryButton href={APK_RELEASE_URL} kbd="A">
                  Get the Android app
                </SecondaryButton>
              </div>
              <p className={`mt-4 text-[13.5px] ${MUTED}`}>Free. No account needed to start reading.</p>
            </div>

            <div className={`grid grid-cols-2 border-t ${LINE} sm:grid-cols-4`}>
              {[
                ["arXiv", "new preprints"],
                ["Hugging Face", "daily papers"],
                ["Hacker News", "discussed papers"],
                ["OpenAlex", "track record"],
              ].map(([name, note], i) => (
                <div
                  key={name}
                  className={`px-4 py-5 text-center ${i % 2 === 0 ? `border-r ${LINE}` : ""} ${i < 2 ? `border-b ${LINE} sm:border-b-0` : ""} ${i === 1 ? `sm:border-r` : ""}`}
                >
                  <p className={`font-display text-[20px] ${INK}`}>{name}</p>
                  <p className={`mt-0.5 font-mono text-[11.5px] uppercase tracking-[0.08em] ${MUTED}`}>{note}</p>
                </div>
              ))}
            </div>
          </Frame>
        </section>

        {/* WHY: ADHD-friendly principles */}
        <section id="why" className="scroll-mt-20 pt-28">
          <SectionHeading
            eyebrow="Built for attention that wanders"
            title={
              <>
                <Mark>One idea at a time.</Mark> Then the next.
              </>
            }
            lead="Papers are written for reviewers, not for a tired brain at 9 a.m. Lekt removes the parts that make starting hard: the wall of text, the unknown time cost and the hunt for the actual result."
          />
          <Frame className="mt-10 bg-[#FAF8F4]">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
              {PRINCIPLES.map((p, i) => (
                <div
                  key={p.title}
                  className={`border-[#D9D2C4] p-6 sm:p-7 ${i > 0 ? "border-t" : ""} ${i === 1 ? "md:border-t-0" : ""} ${
                    i === 2 ? "lg:border-t-0" : ""
                  } ${i % 2 === 0 ? "md:border-r lg:border-r-0" : ""} ${i % 3 !== 2 ? "lg:border-r" : ""}`}
                >
                  <p className="font-mono text-[11.5px] uppercase tracking-[0.1em] text-[#8A5A12]">{p.label}</p>
                  <h3 className="mt-3 text-[19px] font-semibold leading-[1.3] tracking-[-0.01em]">{p.title}</h3>
                  <p className={`mt-2.5 text-[15px] leading-[1.6] ${INK_2}`}>{p.body}</p>
                </div>
              ))}
            </div>
          </Frame>
        </section>

        {/* TRY: interactive card */}
        <section id="try" className="scroll-mt-20 pt-28">
          <SectionHeading
            eyebrow="Try it"
            title={
              <>
                A whole paper, in <Mark>four short answers.</Mark>
              </>
            }
            lead="Tap through the four sections on the card, then switch between Compact and the paper's own words in Original."
          />
          <Frame className="mt-10 bg-[#FAF8F4]">
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px]">
              <div className="flex items-center justify-center bg-[#121110] p-5 sm:p-10">
                <InteractivePaperCard
                  disclosure={disclosure}
                  activeTab={activeTab}
                  showGlossary
                  measure="editorial"
                  onSelectTab={setActiveTab}
                  onToggleDisclosure={setDisclosure}
                />
              </div>
              <div className={`flex flex-col justify-between gap-6 border-t ${LINE} p-6 lg:border-l lg:border-t-0`}>
                <div>
                  <p className={`font-mono text-[11.5px] uppercase tracking-[0.1em] ${MUTED}`}>What you&apos;re looking at</p>
                  <ul className={`mt-4 space-y-3.5 text-[14.5px] leading-[1.55] ${INK_2}`}>
                    <li>
                      <strong className={INK}>Compact</strong> is a two-line answer you can take in at a glance.
                    </li>
                    <li>
                      <strong className={INK}>Original</strong> shows the paper&apos;s own wording and math.
                    </li>
                    <li>
                      Underlined terms open a short definition, so you don&apos;t leave the page to look them up.
                    </li>
                  </ul>
                </div>
                <Link href="/feed" className="inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-[#8A5A12] hover:underline">
                  Read real papers in the feed <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </Frame>
        </section>

        {/* HOW: pipeline */}
        <section id="how" className="scroll-mt-20 pt-28">
          <SectionHeading
            eyebrow="How it works"
            title={
              <>
                Done <Mark>before you wake up.</Mark>
              </>
            }
            lead="A pipeline runs every morning so the feed is ready when you are. The checking step is the important one: a card only gets through if its claims can be found in the paper."
          />
          <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:gap-0">
            {PIPELINE.map((s, i) => (
              <div key={s.step} className={`relative flex ${i < PIPELINE.length - 1 ? "lg:pr-6" : ""}`}>
                <Frame className={`w-full p-5 ${i === 4 ? "bg-[#121110] text-[#F4F1EA]" : "bg-[#FAF8F4]"}`}>
                  <p className={`font-mono text-[11.5px] ${i === 4 ? "text-[#E5A93C]" : MUTED}`}>{s.step}</p>
                  <h3 className="mt-2 text-[17px] font-semibold">{s.title}</h3>
                  <p className={`mt-1.5 text-[14px] leading-[1.55] ${i === 4 ? "text-[#D6D1C7]" : INK_2}`}>{s.body}</p>
                </Frame>
                {i < PIPELINE.length - 1 && (
                  <ArrowRight aria-hidden className="absolute right-0.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-[#706A62] lg:block" />
                )}
              </div>
            ))}
          </div>
          <p className={`mt-4 flex items-start gap-2 font-mono text-[12.5px] leading-[1.6] ${MUTED} lg:justify-end`}>
            <span aria-hidden className="text-[#8A5A12]">↺</span>
            <span>A claim that isn&apos;t in the paper sends the card back to step 04 (up to 3 tries); if it still fails, the card falls back to the abstract.</span>
          </p>
        </section>

        {/* WHY LEKT table */}
        <section className="pt-28">
          <SectionHeading
            eyebrow="Why Lekt"
            title={
              <>
                Less reading about reading. <Mark>More knowing.</Mark>
              </>
            }
          />
          <div className={`mt-8 border-t ${LINE}`}>
            {WHY_ROWS.map(([k, v]) => (
              <div key={k} className={`grid grid-cols-1 gap-1 border-b ${LINE} py-4 sm:grid-cols-[240px_1fr] sm:gap-6`}>
                <p className="text-[15px] font-semibold">{k}</p>
                <p className={`text-[15px] leading-[1.6] ${INK_2}`}>{v}</p>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="grid scroll-mt-20 grid-cols-1 gap-8 pt-28 lg:grid-cols-[1fr_1.6fr]">
          <h2 className="font-sans text-[clamp(30px,3.4vw,44px)] font-semibold leading-[1.1] tracking-[-0.03em]">
            Questions &amp; answers
          </h2>
          <div className={`border-t ${LINE}`}>
            {FAQ.map((item, i) => {
              const open = openFaq === i;
              return (
                <div key={item.q} className={`border-b ${LINE}`}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : i)}
                    aria-expanded={open}
                    className="flex w-full items-center justify-between gap-4 py-4 text-left text-[16px] font-medium"
                  >
                    {item.q}
                    {open ? <Minus className="h-4 w-4 shrink-0" /> : <Plus className="h-4 w-4 shrink-0" />}
                  </button>
                  {open && <p className={`pb-5 text-[15px] leading-[1.65] ${INK_2}`}>{item.a}</p>}
                </div>
              );
            })}
          </div>
        </section>

        {/* CTA */}
        <section className="pt-28">
          <Frame className="bg-[#FAF8F4] px-6 py-14 sm:px-12">
            <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="font-sans text-[clamp(34px,4.6vw,60px)] font-semibold leading-[1.04] tracking-[-0.04em]">
                  Start with <Mark>one paper.</Mark>
                </h2>
                <p className={`mt-4 max-w-[46ch] text-[17px] leading-[1.6] ${INK_2}`}>
                  Thirty seconds is enough to know if it&apos;s for you. Today&apos;s feed is already waiting.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <PrimaryButton href="/feed" kbd="F">
                  Open today&apos;s feed
                </PrimaryButton>
                <SecondaryButton href={APK_RELEASE_URL} kbd="A">
                  Android app
                </SecondaryButton>
              </div>
            </div>
          </Frame>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="relative mx-auto mt-28 max-w-[1120px] px-5 pb-10">
        <Frame className="bg-[#FAF8F4]">
          <div className="grid grid-cols-2 gap-8 p-6 sm:grid-cols-4 sm:p-8">
            <div className="col-span-2 sm:col-span-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center bg-[#121110]">
                  <LektMark size={20} />
                </span>
                <span className="font-display text-[20px] font-medium">Lekt</span>
              </div>
              <p className={`mt-3 max-w-[26ch] text-[14px] leading-[1.55] ${MUTED}`}>
                The research feed sized for your attention.
              </p>
            </div>
            {[
              {
                head: "Product",
                links: [
                  { label: "Live feed", href: "/feed", internal: true },
                  { label: "Why Lekt", href: "#why", internal: true },
                  { label: "How it works", href: "#how", internal: true },
                ],
              },
              {
                head: "Apps",
                links: [
                  { label: "Web app", href: "/feed", internal: true },
                  { label: "Android APK", href: APK_RELEASE_URL },
                ],
              },
              {
                head: "Developers",
                links: [
                  { label: "Source on GitHub", href: GITHUB_REPO_URL },
                  { label: "API docs", href: "https://lekt.onrender.com/docs" },
                ],
              },
            ].map((col) => (
              <div key={col.head}>
                <p className={`font-mono text-[11.5px] uppercase tracking-[0.1em] ${MUTED}`}>{col.head}</p>
                <ul className="mt-3 space-y-2 text-[14.5px]">
                  {col.links.map((l) =>
                    l.internal ? (
                      <li key={l.label}>
                        <Link href={l.href} className={`${INK_2} hover:text-[#121110]`}>
                          {l.label}
                        </Link>
                      </li>
                    ) : (
                      <li key={l.label}>
                        <a href={l.href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 ${INK_2} hover:text-[#121110]`}>
                          {l.label} <ArrowUpRight className="h-3.5 w-3.5" />
                        </a>
                      </li>
                    )
                  )}
                </ul>
              </div>
            ))}
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-3 border-t ${LINE} px-6 py-4 text-[13px] ${MUTED} sm:px-8`}>
            <span>Lekt is a reading tool, not a medical product.</span>
            <a href="#" className="hover:text-[#121110]">
              Back to top
            </a>
          </div>
        </Frame>
      </footer>
    </div>
  );
}

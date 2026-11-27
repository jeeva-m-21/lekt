"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Menu, X } from "lucide-react";
import {
  InteractivePaperCard,
  MobileApkPortraitFragment,
  PipelineStepOneFragment,
  PipelineStepThreeFragment,
  PipelineStepTwoFragment,
  ReaderPortraitFragment,
  type DisclosureMode,
  type PmrcTab,
  type ReadingMeasure,
} from "@/components/landing/InteractivePaperDemo";

const APK_RELEASE_URL = "https://github.com/jeeva-m-21/lekt/releases/tag/v0.1.5";
const GITHUB_REPO_URL = "https://github.com/jeeva-m-21/lekt";

export function LandingPageClient() {
  const [disclosure, setDisclosure] = useState<DisclosureMode>("original");
  const [activeTab, setActiveTab] = useState<PmrcTab>("method");
  const [showGlossary, setShowGlossary] = useState<boolean>(true);
  const [measure, setMeasure] = useState<ReadingMeasure>("editorial");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>("[data-reveal]")
    );

    if (prefersReduced || typeof IntersectionObserver === "undefined") {
      nodes.forEach((el) => {
        el.style.opacity = "1";
        el.style.transform = "translateY(0)";
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const target = entry.target as HTMLElement;
            const delay = target.dataset.delay ?? "0";
            target.style.transitionDelay = `${delay}ms`;
            target.style.opacity = "1";
            target.style.transform = "translateY(0)";
            observer.unobserve(target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );

    nodes.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-[100svh] bg-[#121110] text-[#EDEAE4] selection:bg-[#E5A93C]/25 selection:text-[#EDEAE4]">
      {/* Top Navigation */}
      <header className="fixed inset-x-0 top-0 z-40 bg-[#121110]/95">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-[#EDEAE4] transition-opacity hover:opacity-85"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 32 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <rect
                x="0.5"
                y="0.5"
                width="31"
                height="31"
                rx="8"
                fill="#171614"
                stroke="#2A2825"
                strokeWidth="1"
              />
              <path
                d="M8 7.5C8 6.67157 8.67157 6 9.5 6H19L24 11V24.5C24 25.3284 23.3284 26 22.5 26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
                fill="#FAF8F4"
              />
              <path
                d="M8 7.5C8 6.67157 8.67157 6 9.5 6H10V26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
                fill="#D6D1C7"
              />
              <path d="M19 6L24 11H20C19.4477 11 19 10.5523 19 10V6Z" fill="#D6D1C7" />
              <rect x="12" y="14" width="9.5" height="2.5" rx="1.25" fill="#E5A93C" />
              <rect x="12" y="19" width="7" height="2.5" rx="1.25" fill="#292524" />
            </svg>
            <span className="font-serif text-[21px] font-medium tracking-[-0.02em]">
              Lekt
            </span>
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 text-[15px] text-[#D6D1C7] md:flex"
          >
            <a
              href="#how-it-works"
              className="transition-colors hover:text-[#EDEAE4]"
            >
              How it works
            </a>
            <a
              href="#showcase"
              className="transition-colors hover:text-[#EDEAE4]"
            >
              Reader
            </a>
            <a
              href="#features"
              className="transition-colors hover:text-[#EDEAE4]"
            >
              Controls
            </a>
            <a
              href={APK_RELEASE_URL}
              target="_blank"
              rel="noreferrer"
              className="transition-colors hover:text-[#EDEAE4]"
            >
              Android APK
            </a>
            <Link
              href="/feed"
              className="inline-flex h-10 items-center gap-2 bg-[#E5A93C] px-5 text-[14px] font-semibold text-[#121110] transition-transform duration-150 hover:bg-[#EEB854] active:scale-[0.98]"
            >
              <span>Open Live Feed</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </nav>

          <div className="flex items-center gap-2 md:hidden">
            <Link
              href="/feed"
              className="inline-flex h-9 items-center bg-[#E5A93C] px-3.5 text-[13.5px] font-semibold text-[#121110]"
            >
              Open Feed
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              className="inline-flex h-9 w-9 items-center justify-center bg-[#1A1917] text-[#EDEAE4]"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="bg-[#1A1917] px-5 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-[16px] text-[#EDEAE4]">
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)}>
                How it works
              </a>
              <a href="#showcase" onClick={() => setMobileMenuOpen(false)}>
                Reader
              </a>
              <a href="#features" onClick={() => setMobileMenuOpen(false)}>
                Controls
              </a>
              <a
                href={APK_RELEASE_URL}
                target="_blank"
                rel="noreferrer"
                onClick={() => setMobileMenuOpen(false)}
              >
                Android APK v0.1.5
              </a>
            </div>
          </div>
        )}
      </header>

      {/* HERO — View with two cards in the corner */}
      <section className="relative flex min-h-[100svh] items-center overflow-hidden pt-16">
        <img
          src="/editorial/library-desk-reading-room-mitchell-building.jpg"
          width={1920}
          height={1475}
          alt="Archival photograph of researchers reading at a long wooden library desk"
          className="lekt-hero-drift absolute inset-0 h-full w-full object-cover object-right opacity-55"
        />
        {/* Left-half scrim so headline & supporting sentence have high contrast */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[#121110]/70 md:w-[58%] md:bg-[#121110]/85"
        />

        <div className="relative z-10 mx-auto flex min-h-[calc(100svh-4rem)] w-full max-w-[1440px] flex-col justify-between px-5 py-12 sm:px-8 lg:py-14">
          <div className="my-auto max-w-[620px] pt-6">
            <h1 className="font-serif text-[clamp(34px,4.2vw,64px)] font-medium leading-[1.08] tracking-[-0.025em] text-[#EDEAE4]">
              Read every paper.
              <br />
              Keep the math.
            </h1>
            <p className="mt-5 max-w-[40ch] text-[18px] leading-[1.52] text-[#D6D1C7]">
              A calm daily arXiv feed with 30-second hooks, Compact or Original section toggles, and 60-second audio briefs.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                href="/feed"
                className="inline-flex h-12 items-center gap-2.5 bg-[#E5A93C] px-6 text-[15px] font-semibold text-[#121110] transition-transform duration-150 hover:bg-[#EEB854] active:scale-[0.98]"
              >
                <span>Open Live Feed</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href={APK_RELEASE_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-12 items-center gap-1.5 bg-[#24221F] px-5 text-[15px] font-medium text-[#EDEAE4] transition-colors hover:bg-[#2E2B27]"
              >
                <span>Android APK v0.1.5</span>
                <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Two corner cards */}
          <div className="mt-10 grid w-full grid-cols-2 gap-3 sm:gap-4 lg:ml-auto lg:flex lg:w-auto lg:justify-end">
            <Link
              href="/feed"
              className="group block w-full overflow-hidden bg-[#1A1917] transition-transform duration-200 hover:-translate-y-0.5 lg:w-[220px]"
            >
              <div className="aspect-[3/2] w-full overflow-hidden bg-[#121110]">
                <img
                  src="/editorial/isaac-newton-alchemical-manuscript-page-aq17-2.jpg"
                  width={1920}
                  height={2880}
                  alt="Handwritten manuscript page representing structured reading"
                  className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                />
              </div>
              <div className="flex h-10 items-center justify-between bg-[#F4F3EF] px-3 text-[14px] font-medium text-[#1F1D1A] sm:text-[15px]">
                <span>Live Web Feed</span>
                <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>

            <a
              href={APK_RELEASE_URL}
              target="_blank"
              rel="noreferrer"
              className="group block w-full overflow-hidden bg-[#1A1917] transition-transform duration-200 hover:-translate-y-0.5 lg:w-[220px]"
            >
              <div className="flex aspect-[3/2] w-full flex-col justify-between bg-[#142321] p-3 text-[#EDEAE4] sm:p-3.5">
                <span className="text-[13px] text-[#2DD4BF]">Release v0.1.5</span>
                <span className="font-serif text-[16px] leading-[1.2] sm:text-[18px]">
                  Offline Android Reader
                </span>
              </div>
              <div className="flex h-10 items-center justify-between bg-[#F4F3EF] px-3 text-[14px] font-medium text-[#1F1D1A] sm:text-[15px]">
                <span>Get Android APK</span>
                <ArrowUpRight className="h-4 w-4 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </div>
            </a>
          </div>
        </div>
      </section>

      {/* SECTION 1: intro — Title, note, facts row */}
      <section className="mx-auto max-w-[1440px] px-5 py-28 sm:px-8 lg:py-36">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-6" data-reveal="true" data-delay="0">
            <h2 className="font-serif text-[clamp(40px,4.8vw,72px)] font-normal leading-[1.06] tracking-[-0.025em] text-[#EDEAE4]">
              Built for deep focus.
            </h2>
          </div>
          <div
            className="lg:col-span-3 lg:col-start-10"
            data-reveal="true"
            data-delay="80"
          >
            <p className="max-w-[28ch] text-[16px] leading-[1.55] text-[#D6D1C7]">
              Research papers were typeset for print, not triage. Lekt separates the 30-second decision from the 45-minute read without stripping equations.
            </p>
          </div>
        </div>

        <div className="mt-20 grid grid-cols-2 gap-x-6 gap-y-10 lg:mt-28 lg:grid-cols-4">
          {[
            {
              value: "30 sec",
              note: "Hook before you commit to the full paper",
            },
            {
              value: "4 layers",
              note: "Problem, Method, Results, and Caveats",
            },
            {
              value: "60 sec",
              note: "Spoken audio brief for every ingested paper",
            },
            {
              value: "2 modes",
              note: "Compact synthesis or Original verbatim math",
            },
          ].map((fact, idx) => (
            <div
              key={fact.value}
              data-reveal="true"
              data-delay={String(idx * 70)}
            >
              <p className="font-serif text-[clamp(28px,3vw,44px)] font-normal leading-[1.1] tracking-[-0.02em] text-[#EDEAE4]">
                {fact.value}
              </p>
              <p className="mt-2.5 max-w-[24ch] text-[14.5px] leading-[1.45] text-[#A8A29E]">
                {fact.note}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 2: how-it-works — Call and response column on 42% axis */}
      <section
        id="how-it-works"
        className="mx-auto max-w-[1440px] px-5 py-24 sm:px-8 lg:py-32"
      >
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="lg:col-span-4" data-reveal="true" data-delay="0">
            <p className="text-[15px] leading-[1.5] text-[#A8A29E] lg:max-w-[24ch]">
              Every morning, arXiv preprints pass through a structured extraction pipeline before reaching your feed.
            </p>
          </div>

          <div className="lg:col-span-7 lg:col-start-6">
            <h2
              data-reveal="true"
              data-delay="60"
              className="font-serif text-[clamp(30px,3vw,44px)] font-normal leading-[1.15] tracking-[-0.02em] text-[#EDEAE4]"
            >
              From raw LaTeX to calm reading.
            </h2>

            <div className="mt-14 space-y-20">
              {/* Exchange 1 */}
              <div data-reveal="true" data-delay="80" className="max-w-[560px]">
                <p className="text-[20px] font-medium text-[#EDEAE4]">
                  First, ingest daily preprints.
                </p>
                <div className="mt-4 bg-[#1A1917] p-5 text-[15px] text-[#D6D1C7]">
                  Categories: cs.AI, cs.LG, cs.CL, stat.ML — source LaTeX and figures fetched automatically.
                </div>
                <div className="mt-4 lg:pl-12">
                  <PipelineStepOneFragment />
                </div>
              </div>

              {/* Exchange 2 */}
              <div data-reveal="true" data-delay="80" className="max-w-[560px]">
                <p className="text-[20px] font-medium text-[#EDEAE4]">
                  Then, layer each paper into PMRC.
                </p>
                <div className="mt-4 bg-[#1A1917] p-5 text-[15px] text-[#D6D1C7]">
                  Each section pairs a 2-line Compact scan with verbatim Original equations and first-use glossary definitions.
                </div>
                <div className="mt-4 lg:pl-12">
                  <PipelineStepTwoFragment />
                </div>
              </div>

              {/* Exchange 3 — breaks out wider */}
              <div data-reveal="true" data-delay="80" className="max-w-[740px]">
                <p className="text-[20px] font-medium text-[#EDEAE4]">
                  Finally, rank and read anywhere.
                </p>
                <div className="mt-4 max-w-[560px] bg-[#1A1917] p-5 text-[15px] text-[#D6D1C7]">
                  pgvector embeddings match papers to your reading history while 60-second audio briefs stream on demand.
                </div>
                <div className="mt-4 lg:pl-12">
                  <PipelineStepThreeFragment />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: showcase — Portrait on its own ground (full-bleed chapters) */}
      <section id="showcase" className="w-full">
        {/* Chapter 1 */}
        <div className="relative flex min-h-[96svh] w-full flex-col justify-between bg-[#171614] px-5 py-10 sm:px-8">
          <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between">
            <h2
              data-reveal="true"
              data-delay="0"
              className="font-serif text-[clamp(28px,2.6vw,38px)] font-normal leading-[1.15] tracking-[-0.02em] text-[#EDEAE4]"
            >
              The Single Paper Reader
            </h2>

            <div
              data-reveal="true"
              data-delay="90"
              className="mx-auto my-10 aspect-[3/4] w-full max-w-[460px] overflow-hidden"
            >
              <ReaderPortraitFragment />
            </div>

            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <p className="max-w-[34ch] text-[17px] leading-[1.5] text-[#D6D1C7]">
                Distraction-free typography with adjustable measure, keyboard navigation, and live scroll progress.
              </p>
              <Link
                href="/feed"
                className="inline-flex items-center gap-2 text-[16px] font-medium text-[#E5A93C] hover:underline"
              >
                <span>Open a paper</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>

        {/* Chapter 2 — Archival Manuscript */}
        <div className="relative flex min-h-[96svh] w-full flex-col justify-between bg-[#1F1B17] px-5 py-10 sm:px-8">
          <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between">
            <h3
              data-reveal="true"
              data-delay="0"
              className="font-serif text-[clamp(28px,2.6vw,38px)] font-normal leading-[1.15] tracking-[-0.02em] text-[#EDEAE4]"
            >
              Marginalia that answers back
            </h3>

            <div
              data-reveal="true"
              data-delay="90"
              className="mx-auto my-10 aspect-[3/4] w-full max-w-[460px] overflow-hidden"
            >
              <img
                src="/editorial/isaac-newton-alchemical-manuscript-page-aq17-2.jpg"
                width={1920}
                height={2880}
                loading="lazy"
                alt="Isaac Newton handwritten manuscript page with marginal annotations"
                className="h-full w-full object-cover"
              />
            </div>

            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <p className="max-w-[34ch] text-[17px] leading-[1.5] text-[#D6D1C7]">
                First-use technical terms underline quietly so you can check a definition without leaving the paragraph.
              </p>
              <Link
                href="/feed"
                className="inline-flex items-center gap-2 text-[16px] font-medium text-[#E5A93C] hover:underline"
              >
                <span>Explore the feed</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>

        {/* Chapter 3 — Android APK */}
        <div className="relative flex min-h-[96svh] w-full flex-col justify-between bg-[#142321] px-5 py-10 sm:px-8">
          <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between">
            <h3
              data-reveal="true"
              data-delay="0"
              className="font-serif text-[clamp(28px,2.6vw,38px)] font-normal leading-[1.15] tracking-[-0.02em] text-[#EDEAE4]"
            >
              In your pocket, offline
            </h3>

            <div
              data-reveal="true"
              data-delay="90"
              className="mx-auto my-10 aspect-[3/4] w-full max-w-[460px] overflow-hidden"
            >
              <MobileApkPortraitFragment />
            </div>

            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <p className="max-w-[34ch] text-[17px] leading-[1.5] text-[#D6D1C7]">
                Cache your daily reading queue and 60-second audio briefs on Android for flights and commutes.
              </p>
              <a
                href={APK_RELEASE_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-[16px] font-medium text-[#2DD4BF] hover:underline"
              >
                <span>Download APK v0.1.5</span>
                <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: features — Fixed output, live controls (the one live thing) */}
      <section
        id="features"
        className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:py-0"
      >
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          {/* Left sticky live output */}
          <div className="lg:col-span-6">
            <div className="flex items-center justify-center bg-[#161513] p-5 sm:p-10 lg:sticky lg:top-16 lg:h-[calc(100svh-4rem)]">
              <InteractivePaperCard
                disclosure={disclosure}
                activeTab={activeTab}
                showGlossary={showGlossary}
                measure={measure}
                onSelectTab={setActiveTab}
                onToggleDisclosure={setDisclosure}
              />
            </div>
          </div>

          {/* Right scrollable controls */}
          <div className="lg:col-span-5 lg:col-start-8 lg:py-24">
            <h2
              data-reveal="true"
              data-delay="0"
              className="font-serif text-[clamp(34px,3.2vw,44px)] font-normal leading-[1.12] tracking-[-0.02em] text-[#EDEAE4]"
            >
              Shape the page to your attention.
            </h2>

            <div className="mt-16 space-y-24 lg:space-y-32">
              {/* Control 1: Compact vs Original */}
              <div data-reveal="true" data-delay="60" className="max-w-[44ch]">
                <h3 className="font-serif text-[28px] font-normal leading-[1.2] text-[#EDEAE4]">
                  Switch depth per section
                </h3>
                <p className="mt-3 text-[17px] leading-[1.55] text-[#D6D1C7]">
                  Skim the Compact synthesis when triaging 20 papers, then flip to Original to inspect the exact theorem and notation.
                </p>
                <div className="mt-5 inline-flex bg-[#1A1917] p-1">
                  {(["compact", "original"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDisclosure(mode)}
                      className={`h-11 px-5 text-[14.5px] font-medium capitalize transition-colors ${
                        disclosure === mode
                          ? "bg-[#E5A93C] text-[#121110]"
                          : "text-[#D6D1C7] hover:text-[#EDEAE4]"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              {/* Control 2: PMRC Tabs */}
              <div data-reveal="true" data-delay="60" className="max-w-[44ch]">
                <h3 className="font-serif text-[28px] font-normal leading-[1.2] text-[#EDEAE4]">
                  Jump straight to the proof
                </h3>
                <p className="mt-3 text-[17px] leading-[1.55] text-[#D6D1C7]">
                  Every card normalizes rambling PDFs into four predictable layers: Problem, Method, Results, and Caveats.
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {(["problem", "method", "results", "caveats"] as const).map(
                    (tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setActiveTab(tab)}
                        className={`h-11 px-4 text-[14.5px] font-medium capitalize transition-colors ${
                          activeTab === tab
                            ? "bg-[#E5A93C] text-[#121110]"
                            : "bg-[#1A1917] text-[#D6D1C7] hover:bg-[#24221F]"
                        }`}
                      >
                        {tab}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Control 3: Inline Glossary */}
              <div data-reveal="true" data-delay="60" className="max-w-[44ch]">
                <h3 className="font-serif text-[28px] font-normal leading-[1.2] text-[#EDEAE4]">
                  Clarify unfamiliar notation
                </h3>
                <p className="mt-3 text-[17px] leading-[1.55] text-[#D6D1C7]">
                  First-use terms carry an inline definition popover in Original Method view—click “concentration bound” on the card to inspect it.
                </p>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowGlossary((v) => !v);
                      setDisclosure("original");
                      setActiveTab("method");
                    }}
                    className={`h-11 px-5 text-[14.5px] font-medium transition-colors ${
                      showGlossary
                        ? "bg-[#2DD4BF] text-[#121110]"
                        : "bg-[#1A1917] text-[#D6D1C7] hover:bg-[#24221F]"
                    }`}
                  >
                    {showGlossary ? "Inline Glossary: On" : "Inline Glossary: Off"}
                  </button>
                </div>
              </div>

              {/* Control 4: Reading Measure */}
              <div data-reveal="true" data-delay="60" className="max-w-[44ch]">
                <h3 className="font-serif text-[28px] font-normal leading-[1.2] text-[#EDEAE4]">
                  Tune line measure and rhythm
                </h3>
                <p className="mt-3 text-[17px] leading-[1.55] text-[#D6D1C7]">
                  Adjust density and line height to match your reading speed without changing tabs or losing your place.
                </p>
                <div className="mt-5 inline-flex bg-[#1A1917] p-1">
                  {(["compact", "editorial", "relaxed"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMeasure(m)}
                      className={`h-11 px-4 text-[14.5px] font-medium capitalize transition-colors ${
                        measure === m
                          ? "bg-[#EDEAE4] text-[#121110]"
                          : "text-[#D6D1C7] hover:text-[#EDEAE4]"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5: cta — The idea again, inverted */}
      <section className="flex min-h-[82svh] w-full flex-col justify-between bg-[#F4F3EF] px-5 py-16 text-[#1F1D1A] sm:px-8 lg:py-20">
        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-between">
          <h2
            data-reveal="true"
            data-delay="0"
            className="mt-8 font-serif text-[clamp(44px,8.5vw,122px)] font-normal leading-[0.94] tracking-[-0.03em] text-[#1F1D1A]"
          >
            Stop skimming
            <br />
            forty open tabs.
          </h2>

          <div className="mt-16 flex flex-col justify-between gap-6 pt-8 md:flex-row md:items-end">
            <p className="max-w-[40ch] text-[20px] leading-[1.45] text-[#57534E]">
              Start with today&apos;s arXiv feed in your browser, or install the Android APK for offline reading.
            </p>
            <Link
              href="/feed"
              className="inline-flex h-14 items-center justify-center gap-2.5 bg-[#B45309] px-8 text-[16px] font-semibold text-[#FAF8F4] transition-transform duration-150 hover:bg-[#92400E] active:scale-[0.98]"
            >
              <span>Open Live Feed</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* SECTION 6: footer — Name first, places under it */}
      <footer className="w-full bg-[#F4F3EF] px-5 pb-12 pt-20 text-[#1F1D1A] sm:px-8">
        <div className="mx-auto max-w-[1440px]">
          <p className="font-serif text-[clamp(64px,16vw,220px)] font-normal leading-[0.88] tracking-[-0.04em] text-[#1F1D1A]">
            Lekt
          </p>

          <div className="mt-16 grid grid-cols-1 gap-12 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-5">
              <Link
                href="/feed"
                className="block font-serif text-[30px] leading-[1.2] text-[#B45309] hover:underline"
              >
                Read in Browser
              </Link>
              <a
                href={APK_RELEASE_URL}
                target="_blank"
                rel="noreferrer"
                className="block font-serif text-[30px] leading-[1.2] text-[#B45309] hover:underline"
              >
                Android APK v0.1.5
              </a>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="block font-serif text-[30px] leading-[1.2] text-[#B45309] hover:underline"
              >
                GitHub Repository
              </a>
            </div>

            <div className="grid grid-cols-2 gap-8 text-[15px] text-[#57534E] sm:grid-cols-3 lg:col-span-6 lg:col-start-7">
              <div className="space-y-2.5">
                <p className="font-semibold text-[#1F1D1A]">Product</p>
                <Link href="/feed" className="block hover:text-[#1F1D1A]">
                  Live Paper Feed
                </Link>
                <a href="#how-it-works" className="block hover:text-[#1F1D1A]">
                  Daily Pipeline
                </a>
                <a href="#features" className="block hover:text-[#1F1D1A]">
                  Interactive Card
                </a>
              </div>
              <div className="space-y-2.5">
                <p className="font-semibold text-[#1F1D1A]">Platforms</p>
                <a
                  href={APK_RELEASE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="block hover:text-[#1F1D1A]"
                >
                  Android v0.1.5
                </a>
                <a
                  href="https://lekt.onrender.com/docs"
                  target="_blank"
                  rel="noreferrer"
                  className="block hover:text-[#1F1D1A]"
                >
                  FastAPI Docs
                </a>
              </div>
              <div className="space-y-2.5">
                <p className="font-semibold text-[#1F1D1A]">Source</p>
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="block hover:text-[#1F1D1A]"
                >
                  jeeva-m-21/lekt
                </a>
              </div>
            </div>
          </div>

          <div className="mt-20 flex flex-col justify-between gap-4 pt-6 text-[13.5px] text-[#57534E] sm:flex-row sm:items-center">
            <p>
              Pictures:{" "}
              <a
                href="https://commons.wikimedia.org/wiki/File:Library_desk,_Reading_Room,_Mitchell_Building.jpg"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[#1F1D1A]"
              >
                “Library desk, Reading Room, Mitchell Building”
              </a>{" "}
              by Pix Magazine Photographer (public domain, Wikimedia Commons);{" "}
              <a
                href="https://commons.wikimedia.org/wiki/File:Isaac_Newton_alchemical_manuscript_page_AQ17_(2).jpg"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[#1F1D1A]"
              >
                “Isaac Newton alchemical manuscript page AQ17 (2)”
              </a>{" "}
              by Isaac Newton (public domain, Wikimedia Commons).
            </p>
            <a
              href="#"
              className="shrink-0 font-medium text-[#1F1D1A] hover:underline"
            >
              Back to top
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

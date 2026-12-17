import type { ReactNode } from 'react';

/**
 * Bespoke vector artwork for each genre card. Every genre gets its own
 * recognisable scene (disco ball for Pop, heart for Romantic, dhol for
 * Punjabi…) instead of a repeated icon tile. Shapes use `currentColor`
 * (the genre accent) so each card keeps its own palette.
 */
const ARTWORK: Record<string, ReactNode> = {
  Pop: (
    <>
      <path d="M40 6v10" stroke="currentColor" strokeWidth="1.6" opacity="0.5" />
      <circle cx="40" cy="40" r="22" fill="currentColor" opacity="0.16" />
      <circle cx="40" cy="40" r="22" stroke="currentColor" strokeWidth="2" />
      <path d="M18 40h44M21 30h38M21 50h38M29 21c-5 11-5 27 0 38M40 18c-4 12-4 32 0 44M51 21c5 11 5 27 0 38" stroke="currentColor" strokeWidth="1.2" opacity="0.7" fill="none" />
      <path d="M27 25h26M23 35h34M23 45h34M27 55h26" stroke="currentColor" strokeWidth="1" opacity="0.45" />
      <circle cx="33" cy="32" r="2.4" fill="currentColor" opacity="0.9" />
      <path d="M14 18l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM64 15l1.6 3.2 3.2 1.6-3.2 1.6L64 25l-1.6-3.2-3.2-1.6 3.2-1.6zM67 52l1.2 2.4 2.4 1.2-2.4 1.2L67 60l-1.2-2.4-2.4-1.2 2.4-1.2z" fill="currentColor" opacity="0.85" />
    </>
  ),
  Romantic: (
    <>
      <path d="M40 68C18 52 12 42 12 31c0-9 7-16 16-16 5 0 9 2 12 6 3-4 7-6 12-6 9 0 16 7 16 16 0 11-6 21-28 37z" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="2" />
      <path d="M24 38h8l4-8 5 15 4-7h10" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M63 15c3-4 9-2 9 3 0 5-9 10-9 10s-9-5-9-10c0-5 6-7 9-3z" fill="currentColor" opacity="0.55" />
      <circle cx="15" cy="54" r="2" fill="currentColor" opacity="0.5" />
      <circle cx="66" cy="48" r="1.5" fill="currentColor" opacity="0.6" />
    </>
  ),
  Bollywood: (
    <>
      <circle cx="58" cy="21" r="9" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="58" cy="21" r="3" fill="currentColor" opacity="0.7" />
      <path d="M14 34l46-9 2 9-46 9z" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M18 36l8-2.5 4 7-8 2.5zM32 33l8-2.5 4 7-8 2.5zM46 30l8-2.5 4 7-8 2.5z" fill="currentColor" opacity="0.8" />
      <rect x="15" y="43" width="48" height="24" rx="4" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="2" />
      <path d="M35 48l12 7-12 7z" fill="currentColor" />
      <path d="M20 62h38" stroke="currentColor" strokeWidth="1.4" opacity="0.45" />
    </>
  ),
  'Hip-Hop': (
    <>
      <g transform="rotate(-18 40 40)">
        <rect x="30" y="10" width="20" height="30" rx="10" fill="currentColor" opacity="0.25" stroke="currentColor" strokeWidth="2" />
        <path d="M34 17h12M34 22h12M34 27h12M38 15v17M42 15v17" stroke="currentColor" strokeWidth="1.2" opacity="0.75" />
        <rect x="24" y="40" width="32" height="7" rx="3.5" fill="currentColor" opacity="0.8" />
        <path d="M40 47v16M30 63h20" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </g>
      <path d="M64 16l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="currentColor" opacity="0.8" />
      <path d="M12 52c5 5 12 5 17 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
      <circle cx="15" cy="60" r="2" fill="currentColor" opacity="0.55" />
    </>
  ),
  Rock: (
    <>
      <g transform="rotate(-28 40 42)">
        <path d="M27 32l7 2 16 0 8-7c4-4 10 2 7 7l-7 10-5 1-3 12c-1 4-7 4-7-1l1-14-12-2-8-4c-3-2-1-6 3-4z" fill="currentColor" opacity="0.24" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="34" cy="38" r="3.4" fill="currentColor" opacity="0.85" />
        <path d="M55 22l7-7M58 25l8-4M54 18l4-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M27 28v-5M33 30v-6M39 31v-6" stroke="currentColor" strokeWidth="1.2" opacity="0.65" />
      </g>
      <path d="M12 58l8-9 2 7 8-11 2 9 8-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity="0.65" />
      <path d="M63 45l-3 8h5l-3 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />
    </>
  ),
  Indie: (
    <>
      <circle cx="54" cy="23" r="10" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="1.6" />
      <path d="M54 15v-4M54 35v-4M44 23h4M60 23h-4M47 16l-3-3M64 33l-3-3M47 30l-3 3M64 13l-3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
      <rect x="12" y="37" width="56" height="28" rx="5" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="2" />
      <circle cx="27" cy="51" r="7" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="53" cy="51" r="7" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="27" cy="51" r="2.4" fill="currentColor" opacity="0.85" />
      <circle cx="53" cy="51" r="2.4" fill="currentColor" opacity="0.85" />
      <path d="M34 51h12M20 42h40" stroke="currentColor" strokeWidth="1.3" opacity="0.55" />
    </>
  ),
  Classical: (
    <>
      <path d="M42 12c7 0 10 5 10 10 0 4-3 7-6 8l4 25c1 7-4 12-10 12s-11-5-10-12l3-18c-4-2-6-5-6-9 0-4 2-7 5-9 1-4 4-7 10-7z" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M42 4v9M39 9h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M42 30v34M37 26c2 2 3 2 5 0M37 56c2 2 3 2 5 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.8" />
      <path d="M35 39c-3 2-3 7 0 9M49 39c3 2 3 7 0 9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.75" />
      <path d="M18 50c0-5 4-8 8-8s8 3 8 8v4h-4v-4c0-2-2-4-4-4s-4 2-4 4v4h-4z" fill="currentColor" opacity="0.55" />
      <path d="M62 42v11a4 4 0 1 1-3-4V45l7-2v-4z" fill="currentColor" opacity="0.65" />
    </>
  ),
  EDM: (
    <>
      <path d="M8 56l10-18 6 10 7-20 7 16 6-10 8 22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity="0.55" />
      <circle cx="40" cy="36" r="20" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="2" />
      <circle cx="40" cy="36" r="13" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
      <circle cx="40" cy="36" r="5" fill="currentColor" opacity="0.85" />
      <circle cx="40" cy="36" r="1.6" fill="#fff" opacity="0.9" />
      <path d="M58 20l12-8M60 27l14-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
      <rect x="16" y="57" width="5" height="11" rx="2" fill="currentColor" opacity="0.6" />
      <rect x="25" y="52" width="5" height="16" rx="2" fill="currentColor" opacity="0.75" />
      <rect x="34" y="58" width="5" height="10" rx="2" fill="currentColor" opacity="0.55" />
      <rect x="43" y="50" width="5" height="18" rx="2" fill="currentColor" opacity="0.8" />
      <rect x="52" y="56" width="5" height="12" rx="2" fill="currentColor" opacity="0.6" />
    </>
  ),
  Punjabi: (
    <>
      <path d="M18 30c0-7 8-12 22-12s22 5 22 12v22c0 7-8 12-22 12s-22-5-22-12z" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" />
      <ellipse cx="18" cy="41" rx="5" ry="14" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.6" />
      <ellipse cx="62" cy="41" rx="5" ry="14" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="1.6" />
      <path d="M19 31l44 20M19 51l44-20M24 28l34 26M24 54l34-26" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
      <path d="M28 16c3-4 8-4 11 0M41 16c3-4 8-4 11 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.75" />
      <path d="M12 58l-4 7M68 58l4 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.6" />
    </>
  ),
  'Lo-fi': (
    <>
      <path d="M26 10c-4 5 4 7 0 12M38 8c-4 5 4 7 0 12M50 10c-4 5 4 7 0 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
      <path d="M16 32h38v18c0 9-7 16-16 16h-6c-9 0-16-7-16-16z" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M54 38h4c5 0 8 4 8 8s-3 8-8 8h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M14 30c10-14 32-14 42 0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity="0.75" />
      <rect x="10" y="28" width="7" height="14" rx="3.5" fill="currentColor" opacity="0.75" />
      <rect x="63" y="28" width="7" height="14" rx="3.5" fill="currentColor" opacity="0.75" />
      <path d="M28 40h14M35 40v10" stroke="currentColor" strokeWidth="1.3" opacity="0.5" />
    </>
  ),
  Jazz: (
    <>
      <path d="M33 12c6 0 9 4 9 9 0 4-3 7-6 9l5 16 12 12c4 4 6 9 3 13-3 5-10 5-14 1L27 55c-3-3-4-8-2-12l6-13c-3-2-5-6-5-10 0-5 3-8 7-8z" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M45 62c4 5 12 4 15-1M33 11l7 2M29 16l-6-3M33 20l-7 1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.75" />
      <circle cx="36" cy="35" r="2" fill="currentColor" opacity="0.85" />
      <circle cx="42" cy="42" r="2" fill="currentColor" opacity="0.85" />
      <circle cx="48" cy="49" r="2" fill="currentColor" opacity="0.85" />
      <circle cx="54" cy="56" r="2" fill="currentColor" opacity="0.85" />
      <path d="M58 18v11a4 4 0 1 1-3-4v-6l8-2v-4z" fill="currentColor" opacity="0.65" />
    </>
  ),
  Country: (
    <>
      <circle cx="54" cy="20" r="11" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="1.4" />
      <path d="M54 12v-4M54 32v-4M46 20h-4M66 20h-4M48 14l-3-3M63 29l-3-3M48 26l-3 3M63 11l-3 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
      <path d="M25 30c4 0 7 4 7 9 0 4-3 7-7 7s-7-3-7-7c0-5 3-9 7-9zM47 30c4 0 7 4 7 9 0 4-3 7-7 7s-7-3-7-7c0-5 3-9 7-9z" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 46c8 6 18 7 28 3 10 4 22 4 36-4-6 16-19 24-34 22C24 65 13 57 8 46z" fill="currentColor" opacity="0.32" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M14 47c10 4 24 4 40 0" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.8" />
      <path d="M30 42h8M34 39v7" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
    </>
  ),
  Metal: (
    <>
      <path d="M40 10l7 13 14 3-10 11 2 15-13-7-13 7 2-15L19 26l14-3z" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M26 34h28v14c0 10-6 18-14 22-8-4-14-12-14-22z" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M31 41l7 4-7 4zM49 41l-7 4 7 4z" fill="currentColor" />
      <path d="M35 58h10M37 54v8M43 54v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 20l8 10M68 20l-8 10M11 68l8-8M69 68l-8-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.6" />
    </>
  ),
  Reggae: (
    <>
      <circle cx="58" cy="20" r="12" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M50 22h16M52 27h12M49 17h18" stroke="currentColor" strokeWidth="1.4" opacity="0.55" />
      <path d="M35 68c2-15 4-26 8-36" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M43 32c-9-3-16-9-19-17 8 0 16 4 21 11M43 32c2-10 8-17 17-20-1 9-7 16-15 20M43 32c-8 1-14 5-18 11M43 32c6-2 12-2 18 1M43 32c-4-6-5-12-4-18" fill="currentColor" opacity="0.4" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M14 63c8-4 16-4 24 0M46 63c7-4 14-4 21 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
    </>
  ),
  Folk: (
    <>
      <g transform="rotate(-18 40 40)">
        <path d="M40 10c9 0 15 8 15 18v12c0 9-7 15-15 15s-15-6-15-15V28c0-10 6-18 15-18z" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="2" />
        <circle cx="40" cy="35" r="6" fill="currentColor" opacity="0.55" stroke="currentColor" strokeWidth="1.4" />
        <path d="M40 15v14M33 55v10M47 55v10M40 55v14" stroke="currentColor" strokeWidth="1.3" opacity="0.65" />
        <rect x="32" y="63" width="16" height="5" rx="2" fill="currentColor" opacity="0.6" />
        <path d="M40 21v28" stroke="currentColor" strokeWidth="1" opacity="0.55" />
      </g>
      <path d="M63 16c5-2 9 1 9 6-4 2-8 0-9-6zM66 25c5-1 8 3 7 7-4 2-8-1-7-7z" fill="currentColor" opacity="0.55" />
      <path d="M12 67c7-5 14-5 21 0M55 67c5-4 10-4 15 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.5" />
    </>
  ),
  'K-Pop': (
    <>
      <circle cx="40" cy="40" r="26" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 5" />
      <path d="M40 16l6 15 16 1-12 10 4 16-14-9-14 9 4-16-12-10 16-1z" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="40" cy="40" r="6" fill="currentColor" opacity="0.85" />
      <path d="M40 66v-8M27 57l5-6M53 57l-5-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity="0.65" />
      <path d="M14 20l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM65 52l1.6 3 3 1.6-3 1.6-1.6 3-1.6-3-3-1.6 3-1.6z" fill="currentColor" opacity="0.8" />
    </>
  ),
  Afrobeats: (
    <>
      <circle cx="61" cy="19" r="10" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="1.6" />
      <path d="M61 12v-3M61 29v-3M54 19h-3M71 19h-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.6" />
      <path d="M24 30c0-5 6-8 14-8s14 3 14 8l-4 8 4 18c0 6-6 10-14 10s-14-4-14-10l4-18z" fill="currentColor" opacity="0.24" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <ellipse cx="38" cy="30" rx="14" ry="5" fill="currentColor" opacity="0.4" stroke="currentColor" strokeWidth="1.6" />
      <path d="M25 39l26 11M25 48l26-11M28 58l20-17M28 41l20 17" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
      <path d="M12 56c4-4 8-4 12 0M52 56c4-4 8-4 12 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
      <path d="M10 46c3-3 6-3 9 0M61 42c3-3 6-3 9 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.45" />
    </>
  ),
  Latin: (
    <>
      <circle cx="58" cy="18" r="9" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="1.5" />
      <path d="M58 10v-3M58 29v-3M50 18h-3M69 18h-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
      <g transform="rotate(-22 32 44)">
        <ellipse cx="32" cy="24" rx="9" ry="12" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="2" />
        <path d="M32 36v22c0 4 3 7 7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M25 21c4 3 10 3 14 0M25 27c4 3 10 3 14 0" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
      </g>
      <g transform="rotate(22 48 44)">
        <ellipse cx="48" cy="24" rx="9" ry="12" fill="currentColor" opacity="0.28" stroke="currentColor" strokeWidth="2" />
        <path d="M48 36v22c0 4-3 7-7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M41 21c4 3 10 3 14 0M41 27c4 3 10 3 14 0" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
      </g>
      <path d="M18 62l3 5M62 60l3 5M40 66l2 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
    </>
  ),
  Gospel: (
    <>
      <path d="M20 68V32c0-12 9-22 20-22s20 10 20 22v36z" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="2" />
      <path d="M40 18v44M27 32c0-8 6-14 13-14s13 6 13 14" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
      <path d="M40 26v20M33 34h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M12 24l3 6M68 24l-3 6M10 42l4 3M70 42l-4 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
      <path d="M52 46v12a4 4 0 1 1-3-4V49l8-2v-4z" fill="currentColor" opacity="0.65" />
      <path d="M12 68h56" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.6" />
    </>
  ),
  'R&B': (
    <>
      <circle cx="38" cy="38" r="24" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="2" />
      <circle cx="38" cy="38" r="19" stroke="currentColor" strokeWidth="1.1" opacity="0.5" />
      <circle cx="38" cy="38" r="14" stroke="currentColor" strokeWidth="1" opacity="0.45" />
      <circle cx="38" cy="38" r="8" fill="currentColor" opacity="0.35" stroke="currentColor" strokeWidth="1.3" />
      <path d="M38 34c2-3 6-2 6 2s-6 6-6 6-6-3-6-6 4-5 6-2z" fill="currentColor" />
      <path d="M58 16c3 4 4 9 2 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
      <path d="M62 12c4 6 5 14 2 21" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.4" />
      <path d="M15 62c5-4 10-4 15 0M50 62c5-4 10-4 15 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.5" />
    </>
  ),
  Sad: (
    <>
      <path d="M22 40c-6 0-10-4-10-9 0-6 5-10 11-10 2-8 9-13 17-13 9 0 16 6 18 15 6 0 11 5 11 11 0 4-2 6-6 6z" fill="currentColor" opacity="0.24" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M27 49c0 3-2 5-4 5s-4-2-4-5 4-8 4-8 4 5 4 8zM43 52c0 3-2 5-4 5s-4-2-4-5 4-8 4-8 4 5 4 8zM59 48c0 3-2 5-4 5s-4-2-4-5 4-8 4-8 4 5 4 8z" fill="currentColor" opacity="0.75" />
      <path d="M20 66c5-3 10-3 15 0M44 66c5-3 10-3 15 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.45" />
      <path d="M63 12a9 9 0 1 0 6 15 7 7 0 0 1-6-15z" fill="currentColor" opacity="0.55" />
    </>
  ),
};

export function GenreArt({ genre }: { genre: string }) {
  return (
    <svg
      className="genre-art-svg"
      viewBox="0 0 80 80"
      role="img"
      aria-hidden="true"
      focusable="false"
    >
      {ARTWORK[genre] || (
        <>
          <circle cx="40" cy="40" r="23" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" />
          <path d="M40 24v20a7 7 0 1 1-5-6.7V28l14-3v-6z" fill="currentColor" opacity="0.75" />
        </>
      )}
    </svg>
  );
}

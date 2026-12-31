import { htmlToText } from "./text.js";

export type SeoTarget = ["pages" | "posts" | "documents", number];
export interface Yoast {
  title: string | null;
  metaDesc: string | null;
  opengraphTitle: string | null;
  opengraphDescription: string | null;
  twitterTitle: string | null;
  twitterDescription: string | null;
  opengraphImage: { sourceUrl: string } | null;
  twitterImage: { sourceUrl: string } | null;
  metaRobotsNoindex: string;
  metaRobotsNofollow: string;
  robots: { noarchive: boolean; noimageindex: boolean; nosnippet: boolean };
}

// The addon returns computed backend permalinks even when no override exists.
// Keep canonical and og:url tied to the rendered public path.
export function resolveSeo(
  seo: Yoast | undefined,
  base: { title: string; fullTitle: string; description: string; robots?: string; image: string | null },
  publicImage: (url?: string) => string | null,
) {
  const text = (value?: string | null) => htmlToText(value ?? "");
  const title = text(seo?.title);
  const description = text(seo?.metaDesc) || base.description;
  const image = publicImage(seo?.opengraphImage?.sourceUrl) || base.image;
  const twitterImage = seo ? publicImage(seo.twitterImage?.sourceUrl) || image : null;
  const directives = new Set(base.robots?.toLowerCase().split(/[,\s]+/).filter(Boolean));
  if (seo) {
    const { metaRobotsNoindex: index, metaRobotsNofollow: follow, robots } = seo;
    if (!["index", "noindex"].includes(index) || !["follow", "nofollow"].includes(follow) || !robots)
      throw new Error("[soames] Missing or invalid Yoast robots directives");
    for (const d of [index, follow]) {
      if (d.startsWith("no")) {
        directives.delete(d.slice(2));
        directives.add(d);
      }
    }
    for (const d of ["noarchive", "nosnippet", "noimageindex"] as const)
      if (robots[d]) directives.add(d);
  }
  return {
    fullTitle: title || base.fullTitle,
    description,
    ogTitle: text(seo?.opengraphTitle) || title || base.title,
    ogDescription: text(seo?.opengraphDescription) || description,
    twitterTitle: text(seo?.twitterTitle) || title || base.title,
    twitterDescription: text(seo?.twitterDescription) || description,
    robots: seo ? [...directives].join(", ") : base.robots,
    image, twitterImage,
    card: twitterImage || image ? "summary_large_image" : "summary",
  };
}

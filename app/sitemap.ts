import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const lastModified = new Date();

  return [
    { url: siteUrl, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${siteUrl}/about`, lastModified, changeFrequency: "monthly", priority: 0.7 },
    { url: `${siteUrl}/contact`, lastModified, changeFrequency: "monthly", priority: 0.6 },
    { url: `${siteUrl}/help`, lastModified, changeFrequency: "monthly", priority: 0.7 },
    { url: `${siteUrl}/legal/privacy`, lastModified, changeFrequency: "yearly", priority: 0.4 },
    { url: `${siteUrl}/legal/terms`, lastModified, changeFrequency: "yearly", priority: 0.4 },
    { url: `${siteUrl}/legal/cookies`, lastModified, changeFrequency: "yearly", priority: 0.4 },
    { url: `${siteUrl}/legal/security`, lastModified, changeFrequency: "yearly", priority: 0.4 },
  ];
}

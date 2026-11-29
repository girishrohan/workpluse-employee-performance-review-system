import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/about", "/contact", "/help", "/legal/"],
      disallow: [
        "/api/",
        "/dashboard",
        "/profile",
        "/settings",
        "/employees",
        "/cycles",
        "/assessments",
        "/auth/",
      ],
    },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}

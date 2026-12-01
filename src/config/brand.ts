// The only place the platform's identity and logo assets are referenced. The platform is known by
// the unit's name and carries the Presidency's logo (D-133, D-158).

export const brand = {
  /** The unit's official name, which is also the platform's name: header, page titles, emails, documents. */
  unitName: "وحدة إشرافية للإشراف الفني على المنظمات غير الربحية",
  /** The unit's contact address, shown on the public pages. */
  email: "nps@prh.gov.sa",
  presidencyName: "رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي",
  logo: {
    /** For light surfaces. */
    color: { src: "/brand/prh-logo.png", width: 236, height: 150 },
    /** For dark surfaces and dark mode. */
    white: { src: "/brand/prh-logo-white.png", width: 273, height: 184 },
    alt: "رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي",
  },
  presidencyLogo: {
    src: "/brand/prh-logo.png",
    width: 236,
    height: 150,
    /** For dark surfaces (the footer). */
    white: { src: "/brand/prh-logo-white.png", width: 273, height: 184 },
    alt: "رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي",
  },
  presidencyUrl: "https://www.prh.gov.sa",
} as const;

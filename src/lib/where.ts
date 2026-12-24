/**
 * Whether projects live in the visitor's browser (the public site) or on the server
 * that runs this app (your own computer). Decided when the site is built.
 */
export const ON_DEVICE = process.env.NEXT_PUBLIC_STUDIO_ON_DEVICE === "1";

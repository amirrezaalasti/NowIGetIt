export { themeOf, type Theme } from "../themes";

const RTL = new Set(["ar", "fa", "he", "ur"]);
export const directionOf = (language: string) => (RTL.has(language.split("-")[0]) ? "rtl" : "ltr");

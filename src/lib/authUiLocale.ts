type AuthLanguage = "mm" | "en" | "th";

export function googleButtonLocale(language: AuthLanguage): "my" | "en" | "th" {
  return language === "mm" ? "my" : language === "th" ? "th" : "en";
}

export function signInSeparator(language: AuthLanguage): string {
  return language === "mm" ? "သို့မဟုတ်" : language === "th" ? "หรือ" : "or";
}

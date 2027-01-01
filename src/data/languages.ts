/** The browser converts the first two. The others need the server and an AI key. */
export const LANGUAGES = [
  ['javascript', 'JavaScript'], ['python', 'Python'], ['typescript', 'TypeScript'], ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'], ['go', 'Go'],
  ['rust', 'Rust'], ['php', 'PHP'], ['ruby', 'Ruby'], ['kotlin', 'Kotlin'], ['swift', 'Swift'], ['dart', 'Dart'], ['scala', 'Scala'], ['r', 'R'],
] as const;
export type LanguageId = (typeof LANGUAGES)[number][0];
export const languageName = (id: string) => LANGUAGES.find(([key]) => key === id)?.[1] ?? id;

export function readWords(language: string): Record<string, string | string[]>;
export function languages(): string[];
export function problemsOf(words: Record<string, string | string[]>, english: Record<string, string | string[]>): string[];

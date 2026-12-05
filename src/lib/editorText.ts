import { createDefaultWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';

const DEFAULTS = createDefaultWebsiteEditorConfig();

/**
 * Returns the text typed in the Website Editor when the admin changed it from the
 * built-in default; otherwise returns the storefront's own design text.
 */
export function editorText(
  value: string | undefined | null,
  section: 'homepage' | 'storefront' | 'navigation' | 'checkoutAndStore',
  key: string,
  fallback: string
): string {
  const v = (value ?? '').trim();
  const def = String(((DEFAULTS as unknown as Record<string, Record<string, unknown>>)[section] || {})[key] ?? '').trim();
  return v && v !== def ? v : fallback;
}

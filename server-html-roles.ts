export type PwaShellRole = 'storefront' | 'admin' | 'owner';

export function resolvePwaShellRole(pathname: string): PwaShellRole {
  const clean = (pathname || '/').split('?')[0].toLowerCase();
  if (clean === '/admin' || clean.startsWith('/admin/')) {
    return 'admin';
  }
  if (clean === '/owner' || clean.startsWith('/owner/')) {
    return 'owner';
  }
  return 'storefront';
}

export function applyRolePwaHtmlHead(html: string, role: PwaShellRole): string {
  if (role === 'storefront') return html;

  const isAdmin = role === 'admin';
  const title = isAdmin
    ? 'CRESCENT ADMIN | Operations Console'
    : 'CRESCENT OWNER | Command App';
  const appTitle = isAdmin ? 'CRESCENT ADMIN' : 'CRESCENT OWNER';
  const description = isAdmin
    ? 'CRESCENT CLUB® — Independent Admin Operations Console.'
    : 'CRESCENT CLUB® — Private Owner Command App.';
  const icon192 = isAdmin ? '/pwa-admin-192x192.png' : '/pwa-owner-192x192.png';
  const appleIcon = isAdmin ? '/apple-touch-icon-admin.png' : '/apple-touch-icon-owner.png';
  const manifestHref = isAdmin ? '/manifest-admin.json' : '/manifest-owner.json';

  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
    .replace(
      /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="apple-mobile-web-app-title" content="${appTitle}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${title}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${title}" />`
    )
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${description}" />`
    )
    .replace(
      /<link\s+rel="icon"[^>]*href="[^"]*"[^>]*\/?>/i,
      `<link rel="icon" type="image/png" sizes="192x192" href="${icon192}" />`
    )
    .replace(
      /<link\s+rel="apple-touch-icon"[^>]*href="[^"]*"[^>]*\/?>/i,
      `<link rel="apple-touch-icon" sizes="180x180" href="${appleIcon}" />`
    )
    .replace(
      /<link\s+rel="manifest"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="manifest" href="${manifestHref}" />`
    );
}

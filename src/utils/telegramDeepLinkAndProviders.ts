/**
 * Pure reference helpers for:
 * 1. Anti-Troll Streaming Provider classification (Flatrate/Free/Ads vs. Rent/Buy-only)
 * 2. Smart Telegram Deep-Link resolution (DM main bot, custom bot, private supergroup + topic)
 * 3. Native Android / Android TV app package resolution for Streaming & Telegram URLs
 */

export interface ProviderMonetizationMap {
  flatrate?: number[];
  free?: number[];
  ads?: number[];
  rent?: number[];
  buy?: number[];
}

export interface StreamingProviderOption {
  id: string;
  label: string;
  shortLabel: string;
  icon: string;
  providerIds: number[];
  match: string[];
  buildUrl: (title: string) => string;
  border: string;
  androidPackages: { tv: string[]; mobile: string[] };
}

export interface StreamingProviderButton {
  id: string;
  label: string;
  shortLabel: string;
  icon: string;
  url: string;
  border: string;
  isFlatrate: boolean;
  isPaidOnly: boolean;
  monetization: 'flatrate' | 'free' | 'rent' | 'buy' | 'rent_buy';
  badgeText: string;
  isPreferred: boolean;
}

export const STREAMING_PLATFORMS: StreamingProviderOption[] = [
  {
    id: 'netflix',
    label: 'Netflix',
    shortLabel: 'Netflix',
    icon: '🔴',
    providerIds: [8],
    match: ['netflix'],
    buildUrl: (q) => `https://www.netflix.com/search?q=${encodeURIComponent(q)}`,
    border: '#e50914',
    androidPackages: { tv: ['com.netflix.ninja'], mobile: ['com.netflix.mediaclient'] },
  },
  {
    id: 'disneyplus',
    label: 'Disney+',
    shortLabel: 'Disney+',
    icon: '✨',
    providerIds: [337],
    match: ['disney plus', 'disney+'],
    buildUrl: (q) => `https://www.disneyplus.com/de-de/browse/search?q=${encodeURIComponent(q)}`,
    border: '#38bdf8',
    androidPackages: { tv: ['com.disney.disneyplus'], mobile: ['com.disney.disneyplus'] },
  },
  {
    id: 'prime',
    label: 'Amazon Prime Video',
    shortLabel: 'Prime Video',
    icon: '📦',
    providerIds: [9, 119],
    match: ['amazon prime', 'prime video', 'amazon video'],
    buildUrl: (q) => `https://www.amazon.de/s?k=${encodeURIComponent(q)}&i=instant-video`,
    border: '#00a8e1',
    androidPackages: {
      tv: ['com.amazon.amazonvideo.livingroom', 'com.amazon.firebat'],
      mobile: ['com.amazon.avod.thirdpartyclient'],
    },
  },
  {
    id: 'appletv',
    label: 'Apple TV+',
    shortLabel: 'Apple TV+',
    icon: '🍎',
    providerIds: [350, 2],
    match: ['apple tv'],
    buildUrl: (q) => `https://tv.apple.com/de/search?term=${encodeURIComponent(q)}`,
    border: '#a1a1aa',
    androidPackages: {
      tv: ['com.apple.atve.androidtv.appletv', 'com.apple.atve.amazon.appletv'],
      mobile: ['com.apple.atve.androidtv.appletv'],
    },
  },
  {
    id: 'wow',
    label: 'Sky / WOW',
    shortLabel: 'WOW',
    icon: '🌌',
    providerIds: [30, 170, 130],
    match: ['wow', 'sky'],
    buildUrl: (q) => `https://www.wowtv.de/suche?q=${encodeURIComponent(q)}`,
    border: '#10b981',
    androidPackages: { tv: ['com.sky.skyonline'], mobile: ['com.sky.skyonline'] },
  },
  {
    id: 'paramountplus',
    label: 'Paramount+',
    shortLabel: 'Paramount+',
    icon: '⛰️',
    providerIds: [531],
    match: ['paramount+'],
    buildUrl: (q) => `https://www.paramountplus.com/de/search/?q=${encodeURIComponent(q)}`,
    border: '#3b82f6',
    androidPackages: { tv: ['com.cbs.ca', 'com.cbs.ott'], mobile: ['com.cbs.ca', 'com.cbs.ott'] },
  },
  {
    id: 'crunchyroll',
    label: 'Crunchyroll',
    shortLabel: 'Crunchyroll',
    icon: '🍥',
    providerIds: [283],
    match: ['crunchyroll'],
    buildUrl: (q) => `https://www.crunchyroll.com/de/search?q=${encodeURIComponent(q)}`,
    border: '#f97316',
    androidPackages: { tv: ['com.crunchyroll.crunchyroid'], mobile: ['com.crunchyroll.crunchyroid'] },
  },
];

function matchKeyword(textLower: string, keyword: string): boolean {
  if (!textLower || !keyword) return false;
  const escaped = keyword.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9äöüß])${escaped}(?:$|[^a-z0-9äöüß])`, 'i').test(textLower);
}

/**
 * Strictly separates Flatrate/Free/Ads streaming providers from Rent/Buy-only offers
 * so users are never trolled into opening a paid rental disguised as an Abo stream.
 */
export function classifyStreamingProviders(
  details: {
    title?: string;
    name?: string;
    providers?: string | null;
    paidOnlyProviders?: string | null;
    allProviders?: string | null;
    providerMonetization?: ProviderMonetizationMap | null;
  },
  opts?: { preferredPlatformIds?: string[]; maxFlatrate?: number; maxPaidOnly?: number }
): {
  flatrateButtons: StreamingProviderButton[];
  paidOnlyButtons: StreamingProviderButton[];
} {
  const cleanTitle = String(details.title || details.name || '')
    .replace(/\s*\(\d{4}\)$/, '')
    .trim();
  if (!cleanTitle) return { flatrateButtons: [], paidOnlyButtons: [] };

  const mon = details.providerMonetization || null;
  const flatIds = new Set<number>([
    ...(mon?.flatrate || []),
    ...(mon?.free || []),
    ...(mon?.ads || []),
  ]);
  const freeIds = new Set<number>([...(mon?.free || []), ...(mon?.ads || [])]);
  const rentIds = new Set<number>(mon?.rent || []);
  const buyIds = new Set<number>(mon?.buy || []);

  const flatText = String(details.providers || '').toLowerCase();
  const paidText = String(details.paidOnlyProviders || '').toLowerCase();
  const allText = String(details.allProviders || '').toLowerCase();
  const prefSet = new Set((opts?.preferredPlatformIds || []).map((x) => x.toLowerCase().trim()));

  const flatrateButtons: StreamingProviderButton[] = [];
  const paidOnlyButtons: StreamingProviderButton[] = [];

  for (const pl of STREAMING_PLATFORMS) {
    const idHitFlat = flatIds.size > 0 && pl.providerIds.some((id) => flatIds.has(id));
    const idHitFree = freeIds.size > 0 && pl.providerIds.some((id) => freeIds.has(id));
    const nameHitFlat =
      Boolean(flatText) &&
      flatText !== 'keine angabe' &&
      flatText !== 'derzeit keine flatrate bekannt' &&
      pl.match.some((m) => matchKeyword(flatText, m));

    if (idHitFlat || nameHitFlat) {
      const isFreeOnly =
        idHitFree && !(mon?.flatrate && pl.providerIds.some((id) => mon.flatrate!.includes(id)));
      flatrateButtons.push({
        id: pl.id,
        label: pl.label,
        shortLabel: pl.shortLabel,
        icon: pl.icon,
        url: pl.buildUrl(cleanTitle),
        border: pl.border,
        isFlatrate: true,
        isPaidOnly: false,
        monetization: isFreeOnly ? 'free' : 'flatrate',
        badgeText: isFreeOnly ? 'Gratis' : 'Abo',
        isPreferred: prefSet.has(pl.id),
      });
      continue;
    }

    const idHitRent = rentIds.size > 0 && pl.providerIds.some((id) => rentIds.has(id));
    const idHitBuy = buyIds.size > 0 && pl.providerIds.some((id) => buyIds.has(id));
    const nameHitPaid = Boolean(paidText) && pl.match.some((m) => matchKeyword(paidText, m));
    const nameHitAllFallback =
      !mon && !paidText && Boolean(allText) && pl.match.some((m) => matchKeyword(allText, m));

    if (idHitRent || idHitBuy || nameHitPaid || nameHitAllFallback) {
      const monetization =
        idHitRent && !idHitBuy ? 'rent' : !idHitRent && idHitBuy ? 'buy' : 'rent_buy';
      const badgeText =
        monetization === 'rent'
          ? 'Nur Leihen'
          : monetization === 'buy'
            ? 'Nur Kaufen'
            : 'Nur Leihen/Kaufen';
      paidOnlyButtons.push({
        id: pl.id,
        label: pl.label,
        shortLabel: pl.shortLabel,
        icon: pl.icon,
        url: pl.buildUrl(cleanTitle),
        border: '#f59e0b',
        isFlatrate: false,
        isPaidOnly: true,
        monetization,
        badgeText,
        isPreferred: prefSet.has(pl.id),
      });
    }
  }

  const byPref = (a: StreamingProviderButton, b: StreamingProviderButton) =>
    Number(b.isPreferred) - Number(a.isPreferred);
  flatrateButtons.sort(byPref);
  paidOnlyButtons.sort(byPref);

  return {
    flatrateButtons: flatrateButtons.slice(0, opts?.maxFlatrate ?? 4),
    paidOnlyButtons: paidOnlyButtons.slice(0, opts?.maxPaidOnly ?? 3),
  };
}

export interface TelegramDeepLinkResult {
  webUrl: string;
  nativeTgUrl: string;
  shouldAutoOpenExternal: boolean;
}

export function resolveBestTelegramDeepLink(opts: {
  openMessageUrl?: string;
  botUsername?: string;
  fallbackBotUsername?: string;
  targetMode?: 'dm' | 'group' | 'custom_bot' | string;
  targetGroupChatId?: string;
  targetTopicId?: string;
  isInsideTelegramMiniApp?: boolean;
  hasTelegramApiKey?: boolean;
  afterSendAction?: 'open_minimize' | 'open_close' | 'stay' | string;
}): TelegramDeepLinkResult {
  const mode = String(opts.targetMode || 'dm').toLowerCase();
  const rawOpen = String(opts.openMessageUrl || '').trim();
  const botUser = String(opts.botUsername || opts.fallbackBotUsername || '')
    .replace(/^@/, '')
    .trim();
  const rawGroup = String(opts.targetGroupChatId || '').trim();
  const rawTopic = String(opts.targetTopicId || '').trim();

  let webUrl = '';
  if (/^https?:\/\/t\.me\//i.test(rawOpen)) {
    webUrl = rawOpen;
  } else if (mode === 'group' && /^-100\d+$/.test(rawGroup)) {
    const internalCh = rawGroup.slice(4);
    webUrl = `https://t.me/c/${internalCh}${/^\d+$/.test(rawTopic) ? `/${rawTopic}` : ''}`;
  } else if (botUser && /^[A-Za-z0-9_]{3,64}$/.test(botUser)) {
    webUrl = `https://t.me/${botUser}`;
  }

  let nativeTgUrl = '';
  if (webUrl) {
    const privMatch = webUrl.match(/^https?:\/\/t\.me\/c\/(\d+)(?:\/(\d+))?(?:\/(\d+))?/i);
    if (privMatch) {
      const chId = privMatch[1];
      const second = privMatch[2] || '';
      const third = privMatch[3] || '';
      if (second && third) {
        nativeTgUrl = `tg://privatepost?channel=${chId}&post=${third}&thread=${second}`;
      } else if (second) {
        nativeTgUrl = `tg://privatepost?channel=${chId}&post=${second}`;
      } else {
        nativeTgUrl = `tg://privatepost?channel=${chId}`;
      }
    } else {
      const userMatch = webUrl.match(
        /^https?:\/\/t\.me\/([A-Za-z0-9_]{3,64})(?:\/(\d+))?(?:\?start=([^&#]+))?/i
      );
      if (userMatch) {
        const domain = userMatch[1];
        const post = userMatch[2] || '';
        const startParam = userMatch[3] || '';
        nativeTgUrl =
          `tg://resolve?domain=${encodeURIComponent(domain)}` +
          (post ? `&post=${encodeURIComponent(post)}` : '') +
          (startParam ? `&start=${startParam}` : '');
      }
    }
  }

  const afterAction = String(opts.afterSendAction || 'open_minimize');
  const shouldAutoOpenExternal = Boolean(
    !opts.isInsideTelegramMiniApp &&
      !opts.hasTelegramApiKey &&
      webUrl &&
      afterAction !== 'stay'
  );

  return { webUrl, nativeTgUrl, shouldAutoOpenExternal };
}

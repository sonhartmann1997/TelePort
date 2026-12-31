import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isSafeTelegramHref,
  normalizeTelegramParseMode,
  parseTelegramMessage,
  telegramMessageToPlainText,
  type TelegramAstNode,
} from '../src/utils/telegramMarkdownV2';
import {
  classifyStreamingProviders,
  resolveBestTelegramDeepLink,
} from '../src/utils/telegramDeepLinkAndProviders';

function findNode(nodes: TelegramAstNode[], type: TelegramAstNode['type']): TelegramAstNode | undefined {
  for (const n of nodes) {
    if (n.type === type) return n;
    if ('children' in n && Array.isArray(n.children)) {
      const hit = findNode(n.children, type);
      if (hit) return hit;
    }
  }
  return undefined;
}

describe('Telegram MarkdownV2 parser', () => {
  it('parses bold, italic, underline, strikethrough, spoiler, and nested formatting', () => {
    const input = '*bold _italic_ ~strike~* __underline__ ||secret spoiler||';
    const { mode, nodes } = parseTelegramMessage(input, 'MarkdownV2');
    assert.equal(mode, 'MarkdownV2');
    assert.ok(findNode(nodes, 'bold'));
    assert.ok(findNode(nodes, 'italic'));
    assert.ok(findNode(nodes, 'strike'));
    assert.ok(findNode(nodes, 'underline'));
    assert.ok(findNode(nodes, 'spoiler'));
    assert.equal(
      telegramMessageToPlainText(input, 'MarkdownV2'),
      'bold italic strike underline secret spoiler'
    );
  });

  it('unescapes all 18 Telegram MarkdownV2 reserved characters cleanly', () => {
    const input = '\\_\\*\\[\\]\\(\\)\\~\\`\\>\\#\\+\\-\\=\\|\\{\\}\\.\\!';
    const plain = telegramMessageToPlainText(input, 'MarkdownV2');
    assert.equal(plain, '_*[]()~`>#+-=|{}.!');
  });

  it('parses inline code and fenced code blocks with language while preserving inner markdown chars', () => {
    const input = 'Nutze `/start_now` oder:\n```ts\nconst x = *1* + _2_;\nconst tick = \\`ok\\`;\n```';
    const { nodes } = parseTelegramMessage(input, 'MarkdownV2');
    const codeNode = findNode(nodes, 'code');
    const preNode = findNode(nodes, 'pre');
    assert.equal(codeNode?.type, 'code');
    if (codeNode?.type === 'code') {
      assert.equal(codeNode.value, '/start_now');
    }
    assert.equal(preNode?.type, 'pre');
    if (preNode?.type === 'pre') {
      assert.equal(preNode.language, 'ts');
      assert.equal(preNode.value, 'const x = *1* + _2_;\nconst tick = `ok`;');
    }
  });

  it('parses standard and expandable blockquotes and custom emoji', () => {
    const input =
      '>Standard *Quote*\n**>Zeile 1\n>Zeile 2 mit _Kursiv_||\n![🔥](tg://emoji?id=5368324170671202286)';
    const { nodes } = parseTelegramMessage(input, 'MarkdownV2');
    const quotes = nodes.filter((n) => n.type === 'blockquote');
    assert.equal(quotes.length, 2);
    assert.equal(quotes[0].type === 'blockquote' && quotes[0].expandable, false);
    assert.equal(quotes[1].type === 'blockquote' && quotes[1].expandable, true);

    const emoji = findNode(nodes, 'custom_emoji');
    assert.equal(emoji?.type, 'custom_emoji');
    if (emoji?.type === 'custom_emoji') {
      assert.equal(emoji.emojiId, '5368324170671202286');
      assert.equal(emoji.fallback, '🔥');
    }
  });

  it('accepts safe https/tg links and strips javascript:/data: XSS links', () => {
    assert.equal(isSafeTelegramHref('https://t.me/TelePortBot'), true);
    assert.equal(isSafeTelegramHref('tg://resolve?domain=TelePortBot'), true);
    assert.equal(isSafeTelegramHref('javascript:alert(1)'), false);
    assert.equal(isSafeTelegramHref('data:text/html,<script>alert(1)</script>'), false);

    const { nodes } = parseTelegramMessage(
      '[Safe](https://example.com/a\\)b) und [Evil](javascript:alert\\(1\\))',
      'MarkdownV2'
    );
    const links = nodes.filter((n) => n.type === 'link');
    assert.equal(links.length, 1);
    if (links[0]?.type === 'link') {
      assert.equal(links[0].href, 'https://example.com/a)b');
    }
    assert.equal(
      telegramMessageToPlainText(
        '[Safe](https://example.com/a\\)b) und [Evil](javascript:alert\\(1\\))',
        'MarkdownV2'
      ),
      'Safe und Evil'
    );
  });

  it('supports Legacy Markdown and Telegram HTML with expandable blockquote and tg-spoiler', () => {
    assert.equal(normalizeTelegramParseMode('HTML', '<b>Hi</b>'), 'HTML');
    const htmlParsed = parseTelegramMessage(
      '<b>Titel</b> <tg-spoiler>geheim</tg-spoiler><blockquote expandable>Detail</blockquote><a href="javascript:xss()">Bad</a>',
      'HTML'
    );
    assert.ok(findNode(htmlParsed.nodes, 'bold'));
    assert.ok(findNode(htmlParsed.nodes, 'spoiler'));
    const bq = findNode(htmlParsed.nodes, 'blockquote');
    assert.equal(bq?.type === 'blockquote' && bq.expandable, true);
    assert.equal(findNode(htmlParsed.nodes, 'link'), undefined);

    const legacy = parseTelegramMessage('*Fett* und _Kursiv_ und `code`', 'Markdown');
    assert.equal(legacy.mode, 'Markdown');
    assert.ok(findNode(legacy.nodes, 'bold'));
    assert.ok(findNode(legacy.nodes, 'italic'));
    assert.ok(findNode(legacy.nodes, 'code'));
  });
});

describe('Anti-Troll Streaming Provider classification', () => {
  it('never leaks rent/buy-only providers into flatrateButtons', () => {
    const res = classifyStreamingProviders({
      title: 'Dune: Part Two (2024)',
      providers: '',
      paidOnlyProviders: 'Amazon Prime Video, Apple TV+',
      providerMonetization: {
        flatrate: [],
        free: [],
        ads: [],
        rent: [9, 2],
        buy: [9, 2],
      },
    });
    assert.equal(res.flatrateButtons.length, 0);
    assert.equal(res.paidOnlyButtons.length, 2);
    assert.equal(res.paidOnlyButtons[0].isPaidOnly, true);
    assert.equal(res.paidOnlyButtons[0].badgeText, 'Nur Leihen/Kaufen');
  });

  it('separates flatrate Abo providers from rent-only or buy-only offers and prioritizes user Abos', () => {
    const res = classifyStreamingProviders(
      {
        title: 'The Dark Knight (2008)',
        providers: 'Netflix, Sky / WOW',
        paidOnlyProviders: 'Apple TV+, Amazon Prime Video',
        providerMonetization: {
          flatrate: [8, 30],
          rent: [2],
          buy: [9],
        },
      },
      { preferredPlatformIds: ['wow'] }
    );
    assert.deepEqual(
      res.flatrateButtons.map((b) => b.id),
      ['wow', 'netflix']
    );
    assert.equal(res.flatrateButtons[0].isPreferred, true);
    assert.equal(res.flatrateButtons[0].badgeText, 'Abo');

    const apple = res.paidOnlyButtons.find((b) => b.id === 'appletv');
    const prime = res.paidOnlyButtons.find((b) => b.id === 'prime');
    assert.equal(apple?.badgeText, 'Nur Leihen');
    assert.equal(prime?.badgeText, 'Nur Kaufen');
  });
});

describe('Smart Telegram Deep-Link resolution', () => {
  it('builds tg://privatepost for private supergroup + forum topic and auto-opens when no API key & outside TMA', () => {
    const res = resolveBestTelegramDeepLink({
      openMessageUrl: 'https://t.me/c/1987654321/42/999',
      targetMode: 'group',
      isInsideTelegramMiniApp: false,
      hasTelegramApiKey: false,
      afterSendAction: 'open_minimize',
    });
    assert.equal(res.webUrl, 'https://t.me/c/1987654321/42/999');
    assert.equal(res.nativeTgUrl, 'tg://privatepost?channel=1987654321&post=999&thread=42');
    assert.equal(res.shouldAutoOpenExternal, true);
  });

  it('builds tg://resolve for custom bot DM and disables auto-open when API key exists or afterSendAction is stay', () => {
    const withApiKey = resolveBestTelegramDeepLink({
      botUsername: '@MyCustomSenderBot',
      targetMode: 'custom_bot',
      isInsideTelegramMiniApp: false,
      hasTelegramApiKey: true,
    });
    assert.equal(withApiKey.webUrl, 'https://t.me/MyCustomSenderBot');
    assert.equal(withApiKey.nativeTgUrl, 'tg://resolve?domain=MyCustomSenderBot');
    assert.equal(withApiKey.shouldAutoOpenExternal, false);

    const stayMode = resolveBestTelegramDeepLink({
      botUsername: 'TelePortMainBot',
      isInsideTelegramMiniApp: false,
      hasTelegramApiKey: false,
      afterSendAction: 'stay',
    });
    assert.equal(stayMode.shouldAutoOpenExternal, false);
  });
});

describe('Hover & Android Native Deep-Link Regression Guards', () => {
  it('disables spatial-focus cyberpunk outline on pointer hover for .tp-status-slim-trigger', () => {
    const cssModule = fs.readFileSync(
      path.resolve('worker-modules/08b-3-tma-css-polish-body-shell.js'),
      'utf8'
    );
    assert.match(
      cssModule,
      /body:not\(\.kb-nav-active\):not\(\[data-device="tv"\]\)\s+\.tp-status-slim-trigger\.spatial-focus/,
      'Expected pointer-hover spatial-focus suppression rule for .tp-status-slim-trigger'
    );
  });

  it('maps Netflix TV & Telegram native packages in Android MainActivity.kt', () => {
    const kt = fs.readFileSync(
      path.resolve('android-app/app/src/main/java/com/teleport/app/MainActivity.kt'),
      'utf8'
    );
    assert.match(kt, /com\.netflix\.ninja/);
    assert.match(kt, /com\.netflix\.mediaclient/);
    assert.match(kt, /resolveTelegramNativeUri/);
    assert.match(kt, /tg:\/\/privatepost/);
  });

  it('prioritizes SmartTubeNext before stock YouTube TV and supports ACTION_SEARCH in Android MainActivity.kt & AndroidManifest.xml', () => {
    const kt = fs.readFileSync(
      path.resolve('android-app/app/src/main/java/com/teleport/app/MainActivity.kt'),
      'utf8'
    );
    const manifest = fs.readFileSync(
      path.resolve('android-app/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const smartTubeIdx = kt.indexOf('"com.teamsmart.videomanager.tv"');
    const smartTubeBetaIdx = kt.indexOf('"com.liskovsoft.smarttubetv.beta"');
    const ytTvIdx = kt.indexOf('"com.google.android.youtube.tv"');
    const fireTvYtIdx = kt.indexOf('"com.amazon.firetv.youtube"');
    assert.ok(smartTubeIdx > 0, 'MainActivity.kt must include SmartTube stable package');
    assert.ok(smartTubeBetaIdx > smartTubeIdx, 'MainActivity.kt must include SmartTube beta package');
    assert.ok(ytTvIdx > smartTubeBetaIdx, 'On TV, SmartTubeNext must be prioritized before stock YouTube TV');
    assert.ok(fireTvYtIdx > ytTvIdx, 'MainActivity.kt must include Amazon Fire TV YouTube package');
    assert.match(kt, /resolveYoutubeSearchQuery/);
    assert.match(kt, /Intent\.ACTION_SEARCH/);
    assert.match(kt, /SearchManager\.QUERY/);
    assert.match(manifest, /com\.teamsmart\.videomanager\.tv/);
    assert.match(manifest, /com\.liskovsoft\.smarttubetv\.beta/);
    assert.match(manifest, /com\.google\.android\.youtube\.tv/);
    assert.match(manifest, /com\.amazon\.firetv\.youtube/);
  });

  it('keeps Hero and Detail Trailer buttons always visible with YouTube/SmartTube fallback instead of hiding them', () => {
    const iconsModule = fs.readFileSync(
      path.resolve('worker-modules/08c-1b-tma-js-icons-share-qr.js'),
      'utf8'
    );
    const heroEngine = fs.readFileSync(
      path.resolve('worker-modules/08d-1-tma-js-hero-trailer-engine.js'),
      'utf8'
    );
    const heroControls = fs.readFileSync(
      path.resolve('worker-modules/08d-2-tma-js-hero-slider-controls.js'),
      'utf8'
    );
    const detailTrailer = fs.readFileSync(
      path.resolve('worker-modules/08e-3-tma-js-detail-stage-trailer.js'),
      'utf8'
    );
    const detailStage = fs.readFileSync(
      path.resolve('worker-modules/08f-1-tma-js-detail-stage-episodes.js'),
      'utf8'
    );

    assert.match(iconsModule, /function buildYoutubeTrailerSearchUrlClient\(/);
    assert.match(iconsModule, /function openYoutubeTrailerSearchFallbackClient\(/);
    assert.match(iconsModule, /window\.Telegram\.WebApp\.openLink/);

    // Hero Trailer button must never be hidden when no embeddable trailer exists
    const syncHeroFn = heroEngine.slice(
      heroEngine.indexOf('function syncHeroTrailerAvailabilityButtonClient'),
      heroEngine.indexOf('function resolveHeroSlideTypeCodeClient')
    );
    assert.doesNotMatch(syncHeroFn, /btn\.hidden\s*=\s*true/);
    assert.doesNotMatch(syncHeroFn, /btn\.style\.display\s*=\s*["']none["']/);
    assert.match(syncHeroFn, /youtube-fallback/);
    assert.match(heroEngine, /openYoutubeTrailerSearchFallbackClient\(/);
    assert.doesNotMatch(heroControls, /hideHeroTrailerBtn/);

    // Detail & Sticky Trailer buttons must never be hidden on missing embed
    const syncDetailFn = detailTrailer.slice(
      detailTrailer.indexOf('function syncDetailTrailerAvailabilityUiClient'),
      detailTrailer.indexOf('function activateDetailKenBurnsFallbackClient')
    );
    assert.doesNotMatch(syncDetailFn, /btn\.hidden\s*=\s*!visible/);
    assert.match(syncDetailFn, /youtube-fallback/);
    assert.match(detailTrailer, /openYoutubeTrailerSearchFallbackClient\(/);
    assert.doesNotMatch(detailStage, /hidePrimaryTrailerBtnNow/);
    assert.doesNotMatch(detailStage, /stickyTrailerMissing/);
  });
});

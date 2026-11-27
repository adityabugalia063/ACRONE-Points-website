import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDbReady, queryAll } from '../server/db/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const publicDir = path.resolve(__dirname, '../public');
const itemsDir = path.join(publicDir, 'assets/items');
const badgesDir = path.join(publicDir, 'assets/badges');
const castlesDir = path.join(publicDir, 'assets/castles');

if (!fs.existsSync(itemsDir)) fs.mkdirSync(itemsDir, { recursive: true });
if (!fs.existsSync(badgesDir)) fs.mkdirSync(badgesDir, { recursive: true });
if (!fs.existsSync(castlesDir)) fs.mkdirSync(castlesDir, { recursive: true });

// Rarity glow maps
const rarityColors = {
  common: '#9CA3AF',
  uncommon: '#10B981',
  rare: '#3B82F6',
  epic: '#8B5CF6',
  legendary: '#F59E0B',
  mythic: '#D83C53'
};

function generateFishSvg(item, color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <defs>
    <radialGradient id="bg_${item.id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1F2028"/>
      <stop offset="100%" stop-color="#0E0F14"/>
    </radialGradient>
    <linearGradient id="glow_${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${color}" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="${color}" stop-opacity="0.2"/>
    </linearGradient>
    <filter id="shadow_${item.id}">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="${color}" flood-opacity="0.4"/>
    </filter>
  </defs>
  <rect width="96" height="96" x="2" y="2" rx="16" fill="url(#bg_${item.id})" stroke="${color}" stroke-width="1.5" stroke-opacity="0.4"/>
  <!-- Ambient Wave Motif -->
  <path d="M15 75 Q 35 68, 50 75 T 85 75" fill="none" stroke="${color}" stroke-width="1" stroke-opacity="0.2"/>
  <path d="M15 82 Q 35 75, 50 82 T 85 82" fill="none" stroke="${color}" stroke-width="1" stroke-opacity="0.15"/>
  <!-- Stylized Fish Shape -->
  <g filter="url(#shadow_${item.id})" transform="translate(10, 16) scale(0.8)">
    <!-- Caudal Fin / Tail -->
    <path d="M 18 40 L 2 24 C 8 36, 8 44, 2 56 Z" fill="url(#glow_${item.id})"/>
    <!-- Dorsal Fin -->
    <path d="M 42 22 C 55 12, 68 18, 62 26 Z" fill="${color}" fill-opacity="0.6"/>
    <!-- Pelvic / Anal Fin -->
    <path d="M 38 56 C 48 64, 58 60, 52 54 Z" fill="${color}" fill-opacity="0.5"/>
    <!-- Main Body -->
    <path d="M 18 40 C 25 24, 60 22, 78 40 C 60 58, 25 56, 18 40 Z" fill="url(#glow_${item.id})"/>
    <!-- Scale Accents -->
    <path d="M 38 34 Q 44 40, 38 46" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-opacity="0.5"/>
    <path d="M 46 32 Q 52 40, 46 48" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-opacity="0.6"/>
    <path d="M 54 36 Q 60 40, 54 44" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-opacity="0.7"/>
    <!-- Eye -->
    <circle cx="70" cy="36" r="3.5" fill="#FFFFFF"/>
    <circle cx="71" cy="36" r="1.8" fill="#000000"/>
  </g>
  <circle cx="86" cy="14" r="3" fill="${color}"/>
</svg>`;
}

function generateMiningSvg(item, color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <defs>
    <radialGradient id="bg_${item.id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1F2028"/>
      <stop offset="100%" stop-color="#0E0F14"/>
    </radialGradient>
    <linearGradient id="facetA_${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="${color}"/>
    </linearGradient>
    <linearGradient id="facetB_${item.id}" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${color}"/>
      <stop offset="100%" stop-color="#0A0A0F"/>
    </linearGradient>
    <filter id="shadow_${item.id}">
      <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="${color}" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect width="96" height="96" x="2" y="2" rx="16" fill="url(#bg_${item.id})" stroke="${color}" stroke-width="1.5" stroke-opacity="0.4"/>
  <!-- Subterranean Strata Lines -->
  <path d="M12 28 L 88 32" stroke="${color}" stroke-width="1" stroke-opacity="0.15"/>
  <path d="M12 70 L 88 66" stroke="${color}" stroke-width="1" stroke-opacity="0.15"/>
  <!-- Crystalline Cluster -->
  <g filter="url(#shadow_${item.id})" transform="translate(18, 18) scale(0.65)">
    <!-- Base Cluster Rocks -->
    <polygon points="15,75 35,45 65,55 85,85 10,85" fill="url(#facetB_${item.id})" opacity="0.8"/>
    <!-- Main Crystal Prism -->
    <polygon points="50,10 75,40 50,85 25,40" fill="url(#facetA_${item.id})"/>
    <!-- Left Facet -->
    <polygon points="50,10 25,40 50,85" fill="${color}" fill-opacity="0.6"/>
    <!-- Right Facet Highlights -->
    <polygon points="50,10 75,40 50,85" fill="#FFFFFF" fill-opacity="0.3"/>
    <!-- Secondary Crystal -->
    <polygon points="75,30 95,50 80,78 65,55" fill="url(#facetA_${item.id})" opacity="0.9"/>
    <!-- Sparkle Specular Points -->
    <polygon points="50,6 52,10 56,10 53,13 54,17 50,14 46,17 47,13 44,10 48,10" fill="#FFFFFF"/>
  </g>
  <polygon points="84,12 88,16 84,20 80,16" fill="${color}"/>
</svg>`;
}

function generateChestSvg(item, color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <defs>
    <radialGradient id="bg_${item.id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1F2028"/>
      <stop offset="100%" stop-color="#0E0F14"/>
    </radialGradient>
    <linearGradient id="gold_${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFDF00"/>
      <stop offset="100%" stop-color="${color}"/>
    </linearGradient>
    <filter id="shadow_${item.id}">
      <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="${color}" flood-opacity="0.4"/>
    </filter>
  </defs>
  <rect width="96" height="96" x="2" y="2" rx="16" fill="url(#bg_${item.id})" stroke="${color}" stroke-width="1.5" stroke-opacity="0.4"/>
  <!-- Nautical / Relic Halo -->
  <circle cx="50" cy="50" r="34" fill="none" stroke="${color}" stroke-width="1" stroke-dasharray="3,4" stroke-opacity="0.25"/>
  <!-- Treasure Chest Icon -->
  <g filter="url(#shadow_${item.id})" transform="translate(18, 20) scale(0.65)">
    <!-- Lower Chest Body -->
    <rect x="10" y="42" width="80" height="42" rx="6" fill="#2A1B14" stroke="${color}" stroke-width="3"/>
    <!-- Iron Straps -->
    <rect x="22" y="42" width="8" height="42" fill="${color}" fill-opacity="0.8"/>
    <rect x="70" y="42" width="8" height="42" fill="${color}" fill-opacity="0.8"/>
    <!-- Lid Arc -->
    <path d="M 10 42 C 10 18, 90 18, 90 42 Z" fill="#3D261C" stroke="${color}" stroke-width="3"/>
    <!-- Lid Straps -->
    <path d="M 22 42 C 22 23, 30 23, 30 42 Z" fill="${color}" fill-opacity="0.8"/>
    <path d="M 70 42 C 70 23, 78 23, 78 42 Z" fill="${color}" fill-opacity="0.8"/>
    <!-- Keyhole Lock Core -->
    <rect x="42" y="38" width="16" height="18" rx="3" fill="url(#gold_${item.id})" stroke="#000" stroke-width="1.5"/>
    <circle cx="50" cy="45" r="2.5" fill="#000000"/>
    <polygon points="49,45 51,45 52,52 48,52" fill="#000000"/>
    <!-- Glowing Treasure Spill Line -->
    <line x1="12" y1="42" x2="88" y2="42" stroke="#FFF" stroke-width="2" stroke-opacity="0.8"/>
  </g>
  <circle cx="86" cy="14" r="3" fill="${color}"/>
</svg>`;
}

function generateBadgeSvg(badge) {
  const color = '#D83C53'; // Crimson
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <defs>
    <radialGradient id="bg_${badge.id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#2D151B"/>
      <stop offset="100%" stop-color="#0E0F14"/>
    </radialGradient>
    <linearGradient id="crimsonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FF5B73"/>
      <stop offset="100%" stop-color="#8F293B"/>
    </linearGradient>
    <filter id="badgeGlow">
      <feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#D83C53" flood-opacity="0.6"/>
    </filter>
  </defs>
  <!-- Shield Outline -->
  <path d="M 50 8 L 86 22 C 86 62, 50 88, 50 88 C 50 88, 14 62, 14 22 Z" 
        fill="url(#bg_${badge.id})" stroke="url(#crimsonGrad)" stroke-width="3" filter="url(#badgeGlow)"/>
  <!-- Inner Shield Trim -->
  <path d="M 50 16 L 78 27 C 78 58, 50 78, 50 78 C 50 78, 22 58, 22 27 Z" 
        fill="none" stroke="#D83C53" stroke-width="1.5" stroke-opacity="0.4"/>
  <!-- Star / Emblem in Center -->
  <g transform="translate(30, 28) scale(0.4)">
    <polygon points="50,5 64,36 98,36 70,56 81,88 50,68 19,88 30,56 2,36 36,36" 
             fill="url(#crimsonGrad)" stroke="#FFFFFF" stroke-width="2"/>
  </g>
  <circle cx="50" cy="50" r="5" fill="#FFFFFF" opacity="0.9"/>
</svg>`;
}

async function generateAllAssets() {
  await ensureDbReady();

  // Generate all item assets
  const items = await queryAll(`
    SELECT ci.*, r.id as rarity_id
    FROM catalog_items ci
    JOIN rarities r ON ci.rarity_id = r.id
  `);

  let countItems = 0;
  for (const item of items) {
    const color = rarityColors[item.rarity_id] || '#9CA3AF';
    let svgContent = '';
    if (item.category === 'fish') {
      svgContent = generateFishSvg(item, color);
    } else if (item.category === 'mining') {
      svgContent = generateMiningSvg(item, color);
    } else {
      svgContent = generateChestSvg(item, color);
    }

    const filePath = path.join(itemsDir, `${item.id}.svg`);
    fs.writeFileSync(filePath, svgContent, 'utf8');
    countItems++;
  }

  // Fallback generic item
  fs.writeFileSync(path.join(itemsDir, 'fallback_item.svg'), generateFishSvg({ id: 'fallback' }, '#777782'), 'utf8');

  // Generate all badge assets
  const badges = await queryAll('SELECT * FROM achievements');
  let countBadges = 0;
  for (const badge of badges) {
    const svg = generateBadgeSvg(badge);
    const badgeFile = path.basename(badge.badge_icon) || `${badge.id}.svg`;
    fs.writeFileSync(path.join(badgesDir, badgeFile), svg, 'utf8');
    countBadges++;
  }

  // Fallback generic badge
  fs.writeFileSync(path.join(badgesDir, 'fallback_badge.svg'), generateBadgeSvg({ id: 'fallback' }), 'utf8');

  // Generate Water Castle progressive artwork (Levels 0..20 + fallback)
  let countCastles = 0;
  for (let level = 0; level <= 20; level++) {
    const svg = generateWaterCastleSvg(level);
    fs.writeFileSync(path.join(castlesDir, `castle_level_${level}.svg`), svg, 'utf8');
    countCastles++;
  }
  fs.writeFileSync(path.join(castlesDir, 'fallback_castle.svg'), generateWaterCastleSvg(0, true), 'utf8');

  console.log(`🎨 Successfully generated ${countItems} collectible SVGs, ${countBadges} badge icons, and ${countCastles} Water Castle level artworks!`);
}

function generateWaterCastleSvg(level, isFallback = false) {
  const tier = level >= 15 ? 4 : level >= 10 ? 3 : level >= 5 ? 2 : level >= 1 ? 1 : 0;
  const palettes = [
    { skyTop: '#0B1623', skyBot: '#102438', water: '#0284C7', waterBright: '#38BDF8', stone: '#475569', stoneHi: '#64748B', trim: '#7DD3FC', accent: '#38BDF8', glow: '#0EA5E9' },
    { skyTop: '#09182C', skyBot: '#0F2E4D', water: '#0284C7', waterBright: '#38BDF8', stone: '#3B526B', stoneHi: '#607D9C', trim: '#67E8F9', accent: '#22D3EE', glow: '#06B6D4' },
    { skyTop: '#0A1633', skyBot: '#14305E', water: '#0369A1', waterBright: '#22D3EE', stone: '#334E73', stoneHi: '#5A7CA8', trim: '#38BDF8', accent: '#818CF8', glow: '#38BDF8' },
    { skyTop: '#110D28', skyBot: '#142B59', water: '#0284C7', waterBright: '#67E8F9', stone: '#273F6B', stoneHi: '#4C6FA8', trim: '#D83C53', accent: '#38BDF8', glow: '#D83C53' },
    { skyTop: '#16091A', skyBot: '#0E244D', water: '#0EA5E9', waterBright: '#A5F3FC', stone: '#1E2F54', stoneHi: '#4364A1', trim: '#F59E0B', accent: '#D83C53', glow: '#F59E0B' }
  ];
  const p = palettes[tier];
  const uid = isFallback ? 'fb' : `lv${level}`;

  // Scale & structural complexity smoothly increases with EVERY single level 0..20
  const sideTurrets = level >= 1 ? Math.min(4, Math.floor((level + 1) / 2)) : 0;
  const waveCount = 2 + Math.min(5, Math.floor(level / 3));
  const waterfallCount = level >= 3 ? Math.min(4, Math.floor(level / 4) + 1) : 0;
  const crystalCount = level >= 5 ? Math.min(8, level - 3) : 0;
  const keepWidth = 74 + Math.min(86, level * 4);
  const keepLeft = 160 - keepWidth / 2;
  const keepHeight = 52 + Math.min(92, level * 4.5);
  const keepTop = 196 - keepHeight;
  const spireHeight = 28 + Math.min(54, level * 2.5);
  const spireTop = keepTop - spireHeight;

  let parts = [];

  // Stars / ambient bioluminescent motes (more dense at higher levels)
  const starTotal = 6 + level * 2;
  for (let i = 0; i < starTotal; i++) {
    const sx = ((i * 53 + level * 19) % 288) + 16;
    const sy = ((i * 31 + level * 11) % 130) + 14;
    const sr = (i % 3 === 0 ? 2.1 : 1.2) + (tier >= 3 && i % 5 === 0 ? 0.8 : 0);
    const col = (tier >= 3 && i % 4 === 0) ? p.trim : '#E0F2FE';
    parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr.toFixed(1)}" fill="${col}" opacity="${(0.35 + (i % 4) * 0.15).toFixed(2)}"/>`);
  }

  // Moon / Abyssal Halo behind the castle (Level 10+ gets majestic dual hydro-halo!)
  if (level >= 10) {
    const haloR = 64 + (level - 10) * 3.2;
    parts.push(`<circle cx="160" cy="128" r="${haloR.toFixed(1)}" fill="none" stroke="${p.accent}" stroke-width="1.8" stroke-dasharray="6 4" opacity="0.55"/>`);
    parts.push(`<circle cx="160" cy="128" r="${(haloR - 12).toFixed(1)}" fill="none" stroke="${p.trim}" stroke-width="1.4" opacity="0.45"/>`);
  } else if (level >= 4) {
    parts.push(`<circle cx="248" cy="54" r="${16 + level}" fill="${p.waterBright}" opacity="0.12"/>`);
    parts.push(`<circle cx="248" cy="54" r="${10 + Math.floor(level / 2)}" fill="${p.waterBright}" opacity="0.24"/>`);
  }

  // Floating orbital crystal monoliths (Level 10+)
  if (level >= 10) {
    const monoCount = level >= 15 ? 4 : 2;
    for (let m = 0; m < monoCount; m++) {
      const side = m % 2 === 0 ? -1 : 1;
      const ring = Math.floor(m / 2);
      const mx = 160 + side * (78 + ring * 30 + (level % 3) * 4);
      const my = 96 + ring * 36 - (level % 4) * 3;
      parts.push(`
        <g>
          <polygon points="${mx},${my - 18} ${mx + 9},${my} ${mx},${my + 16} ${mx - 9},${my}" fill="url(#keepGrad_${uid})" stroke="${p.trim}" stroke-width="1.5"/>
          <polygon points="${mx},${my - 18} ${mx + 9},${my} ${mx},${my + 16}" fill="${p.waterBright}" opacity="0.35"/>
          <circle cx="${mx}" cy="${my}" r="2.6" fill="#FFFFFF"/>
        </g>
      `);
    }
  }

  // Ocean Island Base
  parts.push(`<ellipse cx="160" cy="212" rx="${82 + level * 2.4}" ry="22" fill="#0B2239" stroke="${p.waterBright}" stroke-width="1.5" opacity="0.9"/>`);
  parts.push(`<ellipse cx="160" cy="206" rx="${66 + level * 2.1}" ry="14" fill="#163554" stroke="${p.trim}" stroke-width="1" opacity="0.7"/>`);

  // Outer Side Turrets & Aqueduct Wings
  for (let t = 0; t < sideTurrets; t++) {
    const pair = Math.floor(t / 2);
    const dir = t % 2 === 0 ? -1 : 1;
    const tx = 160 + dir * (keepWidth / 2 + 12 + pair * 22);
    const tw = 20 - pair * 2;
    const th = 38 + level * 2.2 - pair * 14;
    const ty = 198 - th;
    parts.push(`
      <rect x="${(tx - tw / 2).toFixed(1)}" y="${ty.toFixed(1)}" width="${tw}" height="${th}" rx="2" fill="${p.stone}" stroke="${p.trim}" stroke-width="1.2"/>
      <polygon points="${tx - tw / 2 - 3},${ty} ${tx},${ty - 16 - (level % 3) * 3} ${tx + tw / 2 + 3},${ty}" fill="${p.stoneHi}" stroke="${p.trim}" stroke-width="1.2"/>
      <rect x="${tx - 2}" y="${ty + 10}" width="4" height="9" rx="2" fill="${p.waterBright}" opacity="0.9"/>
    `);
    // Aqueduct bridge connecting turret to keep on level >= 4
    if (level >= 4) {
      const bx = dir < 0 ? tx + tw / 2 : keepLeft + keepWidth;
      const bw = 14;
      parts.push(`<rect x="${bx.toFixed(1)}" y="${(ty + 18).toFixed(1)}" width="${bw}" height="8" fill="${p.stone}" stroke="${p.waterBright}" stroke-width="0.9"/>`);
    }
  }

  // Main Keep Body
  parts.push(`
    <rect x="${keepLeft.toFixed(1)}" y="${keepTop.toFixed(1)}" width="${keepWidth.toFixed(1)}" height="${keepHeight.toFixed(1)}" rx="4" fill="url(#keepGrad_${uid})" stroke="${p.trim}" stroke-width="1.8"/>
    <rect x="${(keepLeft + 6).toFixed(1)}" y="${(keepTop + 6).toFixed(1)}" width="${(keepWidth - 12).toFixed(1)}" height="${Math.max(10, keepHeight - 16).toFixed(1)}" rx="2" fill="none" stroke="${p.waterBright}" stroke-opacity="0.3" stroke-width="1"/>
  `);

  // Battlements / Crenellations along top of keep
  const merlonCount = Math.max(3, Math.floor(keepWidth / 16));
  const merlonStep = keepWidth / merlonCount;
  for (let m = 0; m < merlonCount; m++) {
    const mx = keepLeft + m * merlonStep + 2;
    parts.push(`<rect x="${mx.toFixed(1)}" y="${(keepTop - 7).toFixed(1)}" width="${Math.max(5, merlonStep - 5).toFixed(1)}" height="7" fill="${p.stoneHi}" stroke="${p.trim}" stroke-width="0.9"/>`);
  }

  // Central Spire / Crown Tower
  const centerW = 28 + Math.min(28, level * 1.4);
  const centerX = 160 - centerW / 2;
  parts.push(`
    <rect x="${centerX.toFixed(1)}" y="${(spireTop + 18).toFixed(1)}" width="${centerW.toFixed(1)}" height="${(keepTop - spireTop).toFixed(1)}" fill="${p.stoneHi}" stroke="${p.trim}" stroke-width="1.5"/>
    <polygon points="${(centerX - 4).toFixed(1)},${(spireTop + 18).toFixed(1)} 160,${spireTop.toFixed(1)} ${(centerX + centerW + 4).toFixed(1)},${(spireTop + 18).toFixed(1)}" fill="url(#roofGrad_${uid})" stroke="${p.trim}" stroke-width="1.6"/>
  `);

  // Trident / Sovereign Crown Apex (Level 8+)
  if (level >= 8) {
    const apexY = spireTop;
    parts.push(`
      <line x1="160" y1="${apexY}" x2="160" y2="${apexY - 18}" stroke="${p.trim}" stroke-width="2.2"/>
      <path d="M 152 ${apexY - 8} L 152 ${apexY - 14} M 168 ${apexY - 8} L 168 ${apexY - 14} M 152 ${apexY - 8} Q 160 ${apexY - 4} 168 ${apexY - 8}" fill="none" stroke="${p.trim}" stroke-width="2"/>
      <circle cx="160" cy="${apexY - 20}" r="3.5" fill="${p.waterBright}"/>
    `);
  } else {
    // Simple pennant flag for beginner castles
    parts.push(`
      <line x1="160" y1="${spireTop}" x2="160" y2="${spireTop - 13}" stroke="#E2E8F0" stroke-width="1.5"/>
      <polygon points="160,${spireTop - 13} 173,${spireTop - 9} 160,${spireTop - 5}" fill="${p.accent}"/>
    `);
  }

  // Glowing Water Gate & Windows
  const gateW = 18 + Math.min(18, Math.floor(level * 0.9));
  const gateH = 24 + Math.min(18, level);
  parts.push(`
    <path d="M ${(160 - gateW / 2).toFixed(1)} 196 L ${(160 - gateW / 2).toFixed(1)} ${(196 - gateH + 8).toFixed(1)} Q 160 ${(196 - gateH - 6).toFixed(1)} ${(160 + gateW / 2).toFixed(1)} ${(196 - gateH + 8).toFixed(1)} L ${(160 + gateW / 2).toFixed(1)} 196 Z"
          fill="#071324" stroke="${p.waterBright}" stroke-width="1.8"/>
    <ellipse cx="160" cy="${(196 - gateH / 2 + 2).toFixed(1)}" rx="${(gateW * 0.25).toFixed(1)}" ry="${(gateH * 0.28).toFixed(1)}" fill="${p.waterBright}" opacity="0.45"/>
  `);

  // Cascading Waterfalls (Level 3+)
  for (let w = 0; w < waterfallCount; w++) {
    const offset = (w - (waterfallCount - 1) / 2) * (keepWidth * 0.34);
    const wx = 160 + (Math.abs(offset) < 10 ? (w % 2 === 0 ? -18 : 18) : offset);
    parts.push(`
      <rect x="${(wx - 4).toFixed(1)}" y="${(keepTop + 20).toFixed(1)}" width="8" height="${Math.max(14, 200 - keepTop - 20).toFixed(1)}" rx="3" fill="url(#waterFall_${uid})" opacity="0.85"/>
      <ellipse cx="${wx.toFixed(1)}" cy="202" rx="9" ry="3" fill="${p.waterBright}" opacity="0.65"/>
    `);
  }

  // Hydro Crystals along castle battlements (Level 5+)
  for (let c = 0; c < crystalCount; c++) {
    const cx = keepLeft + 10 + (c + 0.5) * ((keepWidth - 20) / crystalCount);
    const cy = keepTop + 14;
    parts.push(`<polygon points="${cx.toFixed(1)},${cy - 7} ${(cx + 4).toFixed(1)},${cy} ${cx.toFixed(1)},${cy + 7} ${(cx - 4).toFixed(1)},${cy}" fill="${c % 2 === 0 ? p.waterBright : p.trim}" opacity="0.9"/>`);
  }

  // Ocean Waves at Foreground
  for (let wv = 0; wv < waveCount; wv++) {
    const wy = 218 + wv * 7;
    const amp = 4 + (wv % 2) * 2;
    parts.push(`<path d="M 18 ${wy} Q 65 ${wy - amp}, 112 ${wy} T 208 ${wy} T 302 ${wy}" fill="none" stroke="${p.waterBright}" stroke-width="${wv === 0 ? 2 : 1.2}" stroke-opacity="${(0.75 - wv * 0.1).toFixed(2)}"/>`);
  }

  // Level Badge Pill in corner
  const badgeText = isFallback ? 'CASTLE' : `LV ${level}`;
  parts.push(`
    <rect x="14" y="14" width="66" height="24" rx="12" fill="rgba(9,9,12,0.8)" stroke="${p.trim}" stroke-width="1.3"/>
    <text x="47" y="30" text-anchor="middle" font-family="Rajdhani, Inter, sans-serif" font-size="12" font-weight="700" fill="#F4F4F6">${badgeText}</text>
  `);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 260" width="100%" height="100%">
  <defs>
    <linearGradient id="sky_${uid}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${p.skyTop}"/>
      <stop offset="100%" stop-color="${p.skyBot}"/>
    </linearGradient>
    <linearGradient id="keepGrad_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${p.stoneHi}"/>
      <stop offset="100%" stop-color="${p.stone}"/>
    </linearGradient>
    <linearGradient id="roofGrad_${uid}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${p.waterBright}"/>
      <stop offset="100%" stop-color="${p.water}"/>
    </linearGradient>
    <linearGradient id="waterFall_${uid}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#E0F2FE"/>
      <stop offset="50%" stop-color="${p.waterBright}"/>
      <stop offset="100%" stop-color="${p.water}"/>
    </linearGradient>
    <radialGradient id="aura_${uid}" cx="50%" cy="55%" r="50%">
      <stop offset="0%" stop-color="${p.glow}" stop-opacity="${Math.min(0.45, 0.12 + level * 0.016).toFixed(2)}"/>
      <stop offset="100%" stop-color="${p.glow}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="316" height="256" x="2" y="2" rx="18" fill="url(#sky_${uid})" stroke="${p.trim}" stroke-opacity="0.45" stroke-width="1.5"/>
  <circle cx="160" cy="145" r="120" fill="url(#aura_${uid})"/>
  ${parts.join('\n  ')}
</svg>`;
}

generateAllAssets().catch((err) => {
  console.error('❌ Asset generation failed:', err);
  process.exit(1);
});

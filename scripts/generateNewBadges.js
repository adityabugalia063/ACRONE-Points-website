import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDbClient, queryAll, execute, ensureDbReady } from '../server/db/index.js';
import { ACHIEVEMENTS } from '../server/db/seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const badgesDir = path.resolve(__dirname, '../public/assets/badges');

if (!fs.existsSync(badgesDir)) {
  fs.mkdirSync(badgesDir, { recursive: true });
}

function makeBadgeSvg({ id, primaryColor, secondaryColor, iconEmoji, title }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <defs>
    <radialGradient id="bg_${id}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1E1E26"/>
      <stop offset="100%" stop-color="#0E0F14"/>
    </radialGradient>
    <linearGradient id="grad_${id}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${primaryColor}"/>
      <stop offset="100%" stop-color="${secondaryColor}"/>
    </linearGradient>
    <filter id="glow_${id}">
      <feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="${primaryColor}" flood-opacity="0.5"/>
    </filter>
  </defs>
  <!-- Shield Outline -->
  <path d="M 50 8 L 86 22 C 86 62, 50 88, 50 88 C 50 88, 14 62, 14 22 Z" 
        fill="url(#bg_${id})" stroke="url(#grad_${id})" stroke-width="3" filter="url(#glow_${id})"/>
  <!-- Inner Trim -->
  <path d="M 50 16 L 78 27 C 78 58, 50 78, 50 78 C 50 78, 22 58, 22 27 Z" 
        fill="none" stroke="${primaryColor}" stroke-width="1.5" stroke-opacity="0.35"/>
  <!-- Central Icon -->
  <text x="50" y="58" font-size="34" text-anchor="middle" dominant-baseline="middle">${iconEmoji}</text>
  <circle cx="50" cy="80" r="3" fill="${primaryColor}" opacity="0.8"/>
</svg>`;
}

const badgeConfigs = [
  { file: 'angler_50.svg', primaryColor: '#38BDF8', secondaryColor: '#0284C7', iconEmoji: '🎣', title: 'Legend of the Sea' },
  { file: 'miner_35.svg', primaryColor: '#F59E0B', secondaryColor: '#B45309', iconEmoji: '⛏️', title: 'Core Excavator' },
  { file: 'chest_master.svg', primaryColor: '#A855F7', secondaryColor: '#6B21A8', iconEmoji: '📦', title: 'Relic Hoarder' },
  { file: 'grand_collector_50.svg', primaryColor: '#EC4899', secondaryColor: '#BE185D', iconEmoji: '🏛️', title: 'Museum Curator' },
  { file: 'dragon_hoard.svg', primaryColor: '#F97316', secondaryColor: '#C2410C', iconEmoji: '🐲', title: "Dragon's Hoard" },
  { file: 'castle_1.svg', primaryColor: '#38BDF8', secondaryColor: '#0369A1', iconEmoji: '💧', title: 'Castle Groundbreaking' },
  { file: 'castle_5.svg', primaryColor: '#06B6D4', secondaryColor: '#0E7490', iconEmoji: '🏰', title: 'Aqua Citadel' },
  { file: 'castle_10.svg', primaryColor: '#6366F1', secondaryColor: '#4338CA', iconEmoji: '👑', title: 'Abyssal Sovereign' },
  { file: 'castle_25.svg', primaryColor: '#8B5CF6', secondaryColor: '#5B21B6', iconEmoji: '🔱', title: 'Atlantis Emperor' },
  { file: 'castle_50.svg', primaryColor: '#D83C53', secondaryColor: '#9F1239', iconEmoji: '🌊', title: 'Lord of the Ocean' },
  { file: 'streak_3.svg', primaryColor: '#FCD34D', secondaryColor: '#D97706', iconEmoji: '🔥', title: 'Stream Regular' },
  { file: 'streak_7.svg', primaryColor: '#FB923C', secondaryColor: '#C2410C', iconEmoji: '⚡', title: 'Dedicated Viewer' },
  { file: 'streak_14.svg', primaryColor: '#F87171', secondaryColor: '#DC2626', iconEmoji: '💥', title: 'Stream Champion' },
  { file: 'streak_30.svg', primaryColor: '#D83C53', secondaryColor: '#881337', iconEmoji: '🛡️', title: 'Iron Attendance' },
  { file: 'goti_tycoon.svg', primaryColor: '#FBBF24', secondaryColor: '#D97706', iconEmoji: '💰', title: 'GOTI Tycoon' },
  { file: 'castle_benefactor.svg', primaryColor: '#34D399', secondaryColor: '#059669', iconEmoji: '💎', title: 'Castle Benefactor' }
];

console.log('🎨 Generating badge SVG artwork...');
for (const b of badgeConfigs) {
  const filePath = path.join(badgesDir, b.file);
  const svg = makeBadgeSvg({
    id: b.file.replace('.svg', ''),
    primaryColor: b.primaryColor,
    secondaryColor: b.secondaryColor,
    iconEmoji: b.iconEmoji,
    title: b.title
  });
  fs.writeFileSync(filePath, svg, 'utf-8');
}
console.log(`✓ Generated ${badgeConfigs.length} badge vector icons in ${badgesDir}`);

async function seedNewAchievements() {
  await ensureDbReady();
  console.log('\n🌟 Seeding achievements into the database...');
  for (const ach of ACHIEVEMENTS) {
    await execute(
      `INSERT INTO achievements (
        id, code, name, description, category, badge_icon,
        requirement_type, requirement_value, active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET
        code = excluded.code,
        name = excluded.name,
        description = excluded.description,
        category = excluded.category,
        badge_icon = excluded.badge_icon,
        requirement_type = excluded.requirement_type,
        requirement_value = excluded.requirement_value,
        sort_order = excluded.sort_order;`,
      [
        ach.id,
        ach.code,
        ach.name,
        ach.description,
        ach.category,
        ach.badge_icon,
        ach.requirement_type,
        ach.requirement_value,
        ach.sort_order
      ]
    );
  }
  const total = await queryAll('SELECT COUNT(*) as cnt FROM achievements');
  console.log(`✓ Total achievements in database: ${total[0].cnt}`);
}

seedNewAchievements().catch(console.error);

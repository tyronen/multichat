// Code-native icon, rendered locally; no remote assets or generation service.
import sharp from 'sharp';
import fs from 'node:fs/promises';
const svg=await fs.readFile('public/icon.svg');
for(const [name,size] of [['icon-192',192],['icon-512',512],['apple-icon',180]])await sharp(svg).resize(size,size).png().toFile(`public/${name}.png`);

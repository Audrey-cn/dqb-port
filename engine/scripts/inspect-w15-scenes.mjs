// Read-only inspection of pipeline/out/spec/scenes/chapter-scenes.json (W15).
// Run: cd engine && node scripts/inspect-w15-scenes.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const data = JSON.parse(await readFile(join(repo, 'pipeline/out/spec/scenes/chapter-scenes.json'), 'utf8'));

console.log('top keys:', Object.keys(data));
console.log('schema:', data.schema, 'generatedBy:', data.generatedBy);
console.log('scenes:', data.scenes.length, 'freeCraft:', JSON.stringify(data.freeCraft));

for (const scene of data.scenes) {
  console.log('\n=== chapter', scene.chapter, 'stage', scene.stage, scene.name, '===');
  console.log('keys:', Object.keys(scene));
  console.log('levels:', scene.startLevel, scene.endQuest, scene.nextChapter);
  const start = scene.startScene;
  console.log('startScene entries:', start.entries.map((e) => `${e.kind}:${e.entry}(${e.commandCount})`).join(', '));
  console.log('start lines total:', start.lines.length, 'cameraRows:', start.cameraRows.length);
  for (const e of start.entries) {
    console.log(`  entry ${e.entry} playability=${JSON.stringify(e.playability)} terminator=${e.terminator}`);
    for (const line of e.lines) {
      console.log(`    L#${line.id} cmd=${line.command}(${line.commandName}) label=${JSON.stringify(line.label)} speaker=${JSON.stringify(line.speaker)} ja=${JSON.stringify(line.textJa).slice(0, 90)} en=${JSON.stringify(line.textEn).slice(0, 90)}`);
    }
    for (const c of e.commands) {
      if (c.command !== 2 && c.command !== 6 && c.command !== 19) {
        console.log(`    C#${c.id} cmd=${c.command}(${c.commandName}) args=${JSON.stringify(c.args)} text=${JSON.stringify(c.textJa ?? '').slice(0, 50)}`);
      }
    }
  }
  console.log('start lines[] (flattened):');
  for (const line of start.lines) {
    console.log(`    #${line.id} cmd=${line.command}(${line.commandName}) speaker=${JSON.stringify(line.speaker)} ja=${JSON.stringify(line.textJa).slice(0, 80)}`);
  }
  const end = scene.endScene;
  console.log('endScene keys:', Object.keys(end));
  console.log('complete:', end.completeScene.entry, end.completeScene.commandCount, 'lines:', end.lines?.length,
    'complete lines:', end.completeScene.lines.length, 'farewell:', end.farewellScene === null ? 'null' : `${end.farewellScene.entry} ${end.farewellScene.commandCount} ${end.farewellScene.lines.length} lines`);
  console.log('end lines[]:');
  for (const line of end.lines) {
    console.log(`    #${line.id} cmd=${line.command}(${line.commandName}) speaker=${JSON.stringify(line.speaker)} ja=${JSON.stringify(line.textJa).slice(0, 80)}`);
  }
  if (end.farewellScene !== null) {
    console.log('farewell commands:');
    for (const c of end.farewellScene.commands) {
      console.log(`    C#${c.id} cmd=${c.command}(${c.commandName}) args=${JSON.stringify(c.args)} text=${JSON.stringify(c.textJa ?? '').slice(0, 60)}`);
    }
  }
  console.log('resultScene:', JSON.stringify(scene.resultScene.base), scene.resultScene.rows.length, 'rows');
  for (const row of scene.resultScene.rows) {
    console.log(`    row ${row.row} textId ${row.textId} ja=${JSON.stringify(row.textJa).slice(0, 80)} en=${JSON.stringify(row.textEn).slice(0, 80)} recipes=${row.recipes.length}`);
  }
  console.log('audio:', JSON.stringify(scene.audio));
  console.log('gaps:', JSON.stringify(scene.gaps));
}

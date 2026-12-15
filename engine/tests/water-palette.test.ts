import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {parseBlockTable} from '../src/world/blocks';
import {buildRealPalette} from '../src/world/real-palette';

const json=(file:string)=>JSON.parse(readFileSync('public/assets/real/'+file+'.json','utf8'));

it('uses the blue b001:841 ripple for pond water without exporting the grey b001:809 lettering',()=>{
  const blocks=parseBlockTable(json('tables/blocks'));
  const source=blocks.toMesherPalette();
  const rendered=buildRealPalette(blocks);
  const chips=json('blocks/atlas').tiles;
  expect(chips[469]).toMatchObject({page:'b001',chip:809});
  expect(chips[470]).toMatchObject({page:'b001',chip:841});
  expect(source[80]?.tiles).toEqual([470,470,469,469,470,470]);
  expect(rendered[80]).toEqual({...source[80],tiles:Array(6).fill(470)});
  expect(rendered.some(r=>r?.tiles.includes(469))).toBe(false);
  expect(rendered[120]?.tiles).toEqual(Array(6).fill(576));
  expect(blocks.isFluid(61)).toBe(false);
  expect(rendered[61]).toMatchObject({opaque:true,tiles:[412,412,410,410,413,413]});
  for(const row of source)if(row&&row.id!==80&&row.id!==255)expect(rendered[row.id]).toEqual(row);
  expect(blocks.get(80)?.tiles.top).toBe(469);
});

it('leaves a corrected or rearranged upstream palette alone',()=>{
  const next=json('tables/blocks');
  const water=next.blocks.find((b:{id:number})=>b.id===80);
  water.tiles.top=water.tiles.bottom=576;
  const blocks=parseBlockTable(next);
  expect(buildRealPalette(blocks)[80]).toEqual(blocks.toMesherPalette()[80]);
});

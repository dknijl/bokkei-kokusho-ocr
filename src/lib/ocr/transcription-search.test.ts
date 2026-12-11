import test from 'node:test';
import assert from 'node:assert/strict';
import { searchTranscriptions } from './transcription-search.ts';
const sources = [
  {pageIndex:0,canvasId:'a',label:'1',model:'NDL',view:'live',texts:['山陵是也','清輔']},
  {pageIndex:1,canvasId:'b',label:'2',model:'Minna',view:'json:Minna',texts:['藤原清輔','ABC']},
  {pageIndex:1,canvasId:'b',label:'2',model:'Local',view:'json:Local',texts:['清輔朝臣']},
];
test('search includes other pages and models with exact navigation targets', () => {
  assert.deepEqual(searchTranscriptions(sources,'清輔').map(r=>[r.pageIndex,r.model,r.lineIndex,r.view]),
    [[0,'NDL',1,'live'],[1,'Minna',0,'json:Minna'],[1,'Local',0,'json:Local']]);
});
test('empty, unmatched and case insensitive queries', () => {
  assert.deepEqual(searchTranscriptions(sources,'  '),[]);
  assert.deepEqual(searchTranscriptions(sources,'なし'),[]);
  assert.equal(searchTranscriptions(sources,' abc ')[0].text,'ABC');
});

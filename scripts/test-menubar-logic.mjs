import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const dependency = ts.transpileModule(readFileSync(new URL("../src/utils/accountDashboard.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const source = ts.transpileModule(
  readFileSync(
    new URL("../src/utils/menuBarQuota.ts", import.meta.url),
    "utf8",
  ),
  {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText.replaceAll("'./accountDashboard'", JSON.stringify(`data:text/javascript;base64,${Buffer.from(dependency).toString('base64')}`));
const {
  weeklyQuotaItems,
  observedPercentage,
  observedModelPercentage,
  effectiveModelQuota,
  modelQuotaForWindow,
} = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);
let passed = 0;
const test = (name, check) => {
  check();
  passed++;
  console.log(`PASS ${name}`);
};
test('5h display resolves an already weekly-fused cache without changing effective quota', () => {
  const quota = {quota_groups:[{display_name:'Gemini Models',buckets:[
    {bucket_id:'gemini-weekly',window:'weekly',remaining_fraction:.25,remaining_fraction_known:true,reset_time:'2030-01-07T00:00:00Z'},
    {bucket_id:'gemini-5h',window:'5h',remaining_fraction:.8,remaining_fraction_known:true,reset_time:'2030-01-01T02:00:00Z'},
  ]}]};
  const model={name:'gemini-3.8-flash',percentage:25,percentage_known:true,observed_remaining_fraction:.25,quota_bucket_id:'gemini-weekly',reset_time:'2030-01-07T00:00:00Z'};
  assert.deepEqual(modelQuotaForWindow(model,quota,'5h'),{percentage:80,resetTime:'2030-01-01T02:00:00Z',window:'5h'});
  assert.equal(modelQuotaForWindow(model,quota,'weekly').percentage,25);
  assert.equal(effectiveModelQuota(model,quota).percentage,25);
  assert.equal(modelQuotaForWindow(model,{quota_groups:[]},'5h').percentage,null);
  assert.equal(modelQuotaForWindow(model,{quota_groups:[]},'5h').resetTime,undefined);
  assert.equal(modelQuotaForWindow({...model,percentage_known:false,quota_bucket_id:undefined},quota,'5h').resetTime,undefined);
});
test('window display retains a tighter primary model observation and rejects conflicting 5h data', () => {
  const bucket={bucket_id:'gemini-5h',window:'5h',remaining_fraction:.8,remaining_fraction_known:true,reset_time:'2030-01-01T04:00:00Z'};
  const quota={quota_groups:[{display_name:'Gemini Models',buckets:[bucket,
    {bucket_id:'gemini-weekly',window:'weekly',remaining_fraction:.1,remaining_fraction_known:true,reset_time:'2030-01-07T00:00:00Z'},
  ]}]};
  const model={name:'gemini-test',percentage:10,percentage_known:true,observed_remaining_fraction:.1,quota_bucket_id:'gemini-weekly',reset_time:'2030-01-07T00:00:00Z',primary_quota:{remaining_fraction:.12,reset_time:'2030-01-01T02:00:00Z'}};
  assert.equal(modelQuotaForWindow(model,quota,'5h').percentage,12);
  assert.equal(modelQuotaForWindow(model,quota,'5h').resetTime,'2030-01-01T02:00:00Z');
  quota.quota_groups[0].buckets.push({...bucket,remaining_fraction:.3});
  assert.equal(modelQuotaForWindow(model,quota,'5h').percentage,null);
});
test('5h view never mistakes a weekly-capped primary_quota reset for 5h quota', () => {
  const quota = {quota_groups:[{display_name:'Gemini Models',buckets:[
    {bucket_id:'gemini-weekly',window:'weekly',remaining_fraction:.2497,remaining_fraction_known:true,reset_time:'2026-11-21T13:23:03Z'},
    {bucket_id:'gemini-5h',window:'5h',remaining_fraction:1,remaining_fraction_known:true,reset_time:'2026-11-16T11:58:08Z'},
  ]}]};
  const model={name:'gemini-4-hydrogen-high',percentage:25,percentage_known:true,observed_remaining_fraction:.2497,quota_bucket_id:'gemini-weekly',reset_time:'2026-11-21T13:23:03Z',primary_quota:{remaining_fraction:.2497,reset_time:'2026-11-21T13:23:03Z'}};
  assert.deepEqual(modelQuotaForWindow(model,quota,'5h'),{percentage:100,resetTime:'2026-11-16T11:58:08Z',window:'5h'});
  assert.deepEqual(modelQuotaForWindow(model,quota,'weekly'),{percentage:24.97,resetTime:'2026-11-21T13:23:03Z',window:'weekly'});
  const disabledModel = { name: 'gemini-4-hydrogen-disabled', percentage: 0, percentage_known: false, reset_time: '', primary_quota: { remaining_fraction: null, reset_time: '' } };
  assert.equal(modelQuotaForWindow(disabledModel, quota, '5h').percentage, null);
  assert.equal(modelQuotaForWindow(disabledModel, quota, 'weekly').percentage, null);
  assert.equal(effectiveModelQuota(disabledModel, quota).percentage, null);
});
test('unavailable 5h data never borrows weekly and Argon stays explicitly weekly', () => {
  const model={name:'gemini-test',percentage:25,percentage_known:true,quota_bucket_id:'gemini-weekly',reset_time:'2030-01-07T00:00:00Z'};
  const quota={quota_groups:[{display_name:'Gemini Models',buckets:[
    {bucket_id:'gemini-5h',window:'5h',remaining_fraction:0,remaining_fraction_known:false,reset_time:''},
    {bucket_id:'gemini-weekly',window:'weekly',remaining_fraction:.25,remaining_fraction_known:true,reset_time:model.reset_time},
  ]},{display_name:'Gemini 4 Argon',buckets:[{bucket_id:'gemini-argon-wtu-weekly',window:'weekly',remaining_fraction:.6,remaining_fraction_known:true,reset_time:model.reset_time}]}]};
  assert.equal(modelQuotaForWindow(model,quota,'5h').percentage,null);
  assert.equal(modelQuotaForWindow({name:'gemini-4-argon',percentage:0,percentage_known:false},quota,'5h').window,'weekly');
  assert.equal(modelQuotaForWindow({name:'gemini-4-argon',percentage:0,percentage_known:false},quota,'5h').percentage,60);
  quota.quota_groups[0].buckets[0].remaining_fraction=1;
  quota.quota_groups[0].buckets[0].remaining_fraction_known=true;
  quota.quota_groups[0].buckets[1].remaining_fraction_known=false;
  assert.equal(modelQuotaForWindow(model,quota,'5h').percentage,100);
});
test('account weekly labels and knownness preserve a dedicated Argon pool', () => {
  const q={quota_groups:[{display_name:'Gemini 4 Argon',buckets:[{bucket_id:'gemini-argon-wtu-weekly',window:'weekly',remaining_fraction:0,remaining_fraction_known:false,reset_time:''}]}]};
  assert.equal(weeklyQuotaItems(q)[0].title,'Gemini 4 Argon');
  assert.equal(weeklyQuotaItems(q)[0].kind,'argon');
  assert.equal(weeklyQuotaItems(q)[0].percentage,null);
  q.quota_groups[0].buckets[0].remaining_fraction_known=true;
  assert.equal(weeklyQuotaItems(q)[0].percentage,0);
});
test('unknown fused model quota cannot expose an old percentage', () => {
  assert.equal(observedModelPercentage({name:'gemini-4-argon-high',percentage:100,percentage_known:false,reset_time:''}),null);
  assert.equal(observedModelPercentage({name:'gemini-4-argon-high',percentage:0,percentage_known:true,reset_time:''}),0);
  assert.equal(observedModelPercentage(undefined),null);
});
test('effective model quota caps 5h observation when weekly pool is more restrictive', () => {
  const quota = {
    models: [],
    last_updated: 1,
    is_forbidden: false,
    quota_groups: [
      {
        display_name: 'Claude and GPT models',
        buckets: [
          { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0.0061, remaining_fraction_known: true, reset_time: '2030-01-05T12:00:00Z' },
          { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, remaining_fraction_known: true, reset_time: '2030-01-01T05:00:00Z' },
        ],
      },
    ],
  };
  const model = { name: 'claude-sonnet-4-6', percentage: 100, percentage_known: true, observed_remaining_fraction: 1.0, reset_time: '2030-01-01T05:00:00Z' };
  const resolved = effectiveModelQuota(model, quota);
  assert.ok(Math.abs(resolved.percentage - 0.61) < 1e-9);
  assert.equal(resolved.resetTime, '2030-01-05T12:00:00Z');
  assert.equal(effectiveModelQuota({ name: 'claude-sonnet-4-6', percentage: 0, reset_time: '' }, quota).percentage, null);
});
test('effective quota preserves Argon independence and rejects conflicting observations', () => {
  const bucket = (id, window, remaining_fraction) => ({ bucket_id:id, window, remaining_fraction, remaining_fraction_known:true, reset_time:'2030-01-07T00:00:00Z' });
  const quota = {quota_groups:[
    {display_name:'Gemini',buckets:[bucket('gemini-5h','5h',1),bucket('gemini-weekly','weekly',0)]},
    {display_name:'Gemini 4 Argon',buckets:[bucket('gemini-argon-wtu-weekly','weekly',.6)]},
  ]};
  const model = {name:'gemini-3.8-flash',percentage:100,percentage_known:true,reset_time:''};
  assert.equal(effectiveModelQuota(model, quota).percentage,0);
  assert.equal(effectiveModelQuota({name:'gemini-4-argon',percentage:0,percentage_known:false},quota).percentage,60);
  assert.equal(effectiveModelQuota({name:'gemini-4-argon',percentage:0,percentage_known:false},{quota_groups:[]}).percentage,null);
  quota.quota_groups[0].buckets.push(bucket('gemini-weekly','weekly',.3));
  assert.equal(effectiveModelQuota(model,quota).percentage,null);
  assert.equal(effectiveModelQuota({name:'gemini-4-argon',percentage:0,percentage_known:false},quota).percentage,60);
});
test("missing observations and legacy ambiguous zeros are not exhausted", () => {
  assert.equal(observedPercentage(0), null);
  assert.equal(observedPercentage(0, false), null);
  assert.equal(observedPercentage(0, true), 0);
  assert.equal(observedPercentage(70, false), null);
});
test("read-only model fractions retain precision through legacy truncation/rounding", () => {
  for (const fraction of [0.009, 0.004]) {
    for (const percentage of [Math.trunc(fraction*100), Math.round(fraction*100)]) {
      const remaining = observedModelPercentage({name:"model",percentage,percentage_known:true,observed_remaining_fraction:fraction,reset_time:""});
      assert.ok(Math.abs(remaining-fraction*100)<1e-12);
      assert.ok(remaining>0);
    }
  }
});
test("the compact panel has no scroll surfaces or decorative gradients", () => {
  const css = readFileSync(
    new URL("../src/components/menubar/MenuBarDashboard.css", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(css, /overflow(?:-y)?:\s*(auto|scroll)/);
  assert.doesNotMatch(css, /(?<!repeating-)linear-gradient/);
  assert.match(css, /overflow:\s*hidden/);
});
// Account inspection and live/saved identity badges are exercised by the UI suite.
test("reopening a window cannot replay stale Dock preferences", () => {
  const desktop = readFileSync(new URL("../src-tauri/src/modules/desktop.rs", import.meta.url), "utf8");
  const show = desktop.slice(desktop.indexOf("pub fn show_main("), desktop.indexOf("pub fn open_app_page("));
  assert.doesNotMatch(show, /load_app_config|apply_dock_preference|set_activation_policy/);
  assert.match(show, /reconcile_dock_preference\(app\)/);
  assert.match(desktop, /reconcile_dock_preference\(window\.app_handle\(\)\)/);
  assert.match(desktop, /dock_error: std::sync::Mutex<Option<String>>/);
});
console.log(`${passed} tests passed`);

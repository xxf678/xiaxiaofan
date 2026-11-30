const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname,"..");
function run(code) {
  const context = vm.createContext({});
  const html = fs.readFileSync(path.join(root,"style-clone-studio.html"),"utf8");
  const engine = html.match(/<script id="style-engine">([\s\S]*?)<\/script>/)[1];
  vm.runInContext(fs.readFileSync(path.join(root,"profile.js"),"utf8"),context);
  vm.runInContext(engine,context);
  return vm.runInContext(code,context);
}
const scenario = `const p=parseProfile(JSON.stringify(SOLAR_TERM_PROFILE));
  const b={kind:"infographic",topic:{zh:"统计信息图",en:"Statistical infographic"},
    content:{zh:"保留数据 5 和 10",en:"Preserve data 5 and 10"},delivery:"横版 3:2",
    template:false};`;

test("横版跨品类保留配色，释放竖版构图，四版导出一致",()=>{
  const result=run(`(() => { ${scenario}
    p.parameters.negative_space=[0.2,0.4];
    p.parameters.subject_area=[0.3,0.5];
    const a=exportVariants(p,{...b,task:"transfer"});
    const z=exportVariants(p,{...b,task:"switch"});
    return {a,z,after:p.locks}; })()`);
  const zh=JSON.parse(result.a.zh), en=JSON.parse(result.a.en);
  const original=JSON.parse(result.z.zh);
  assert.equal(zh["元数据"]["风格编号"],original["元数据"]["风格编号"]);
  assert.equal(zh["元数据"]["任务模式"],"transfer");
  assert.equal(en.metadata.mode,"transfer");
  assert.ok(zh["风格锁定区"]["规则"].some(x=>x["维度"]==="B1"));
  for (const id of ["A1","B3","B4","D1","E1","E2","E3"]) {
    assert.ok(!en.style_locked.rules.some(x=>x.dimension===id));
    assert.ok(!en.style_locked.anchors.includes(id));
    assert.ok(result.after.some(x=>x.dimension===id));
  }
  assert.equal(zh["风格锁定区"]["共享参数"]["留白范围"],undefined);
  assert.equal(en.style_locked.parameters.subject_area,undefined);
  assert.deepEqual(original["风格锁定区"]["共享参数"]["留白范围"],[0.2,0.4]);
  for (const prompt of Object.values(result.a)) {
    assert.doesNotMatch(prompt,/5:7/);
    assert.match(prompt,/5.+10/);
  }
  assert.match(result.z.natural,/5:7/);
  assert.match(result.a.natural,/比例尺|单位/);
});

test("系列与旧档案复用保留既有行为",()=>{
  const result=run(`(() => { ${scenario}
    const older=parseProfile(JSON.stringify(EXAMPLE));
    const v=exportVariants(older,{...b,task:"transfer"});
    const s=exportVariants(p,{...b,task:"expand",series:{anchor:"节气标记",frame:"冬至",index:1,count:2}});
    return {v,s}; })()`);
  const oldRules=JSON.parse(result.v.en).style_locked.rules;
  assert.ok(oldRules.find(x=>x.dimension==="medium"));
  assert.ok(!oldRules.find(x=>x.dimension==="composition"));
  assert.match(result.s.natural,/5:7/);
  assert.match(result.s.natural,/冬至/);
});

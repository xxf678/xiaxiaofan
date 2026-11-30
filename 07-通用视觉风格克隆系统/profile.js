"use strict";

const STYLE_DIMENSIONS = {
  A1: ["风格本体", "Visual identity"],
  B1: ["色彩", "Color"],
  B2: ["光影", "Lighting"],
  B3: ["构图与阅读顺序", "Composition and reading order"],
  B4: ["尺度与比例", "Scale and proportion"],
  C1: ["线质、造型、字形与图符", "Linework, forms, typography and symbols"],
  C2: ["边缘与前后层级", "Edges and depth hierarchy"],
  C3: ["完成度", "Level of finish"],
  C4: ["媒介与肌理", "Medium and texture"],
  D1: ["主体融入方式", "Subject integration"],
  E1: ["信息密度", "Information density"],
  E2: ["视觉锚点", "Visual anchors"],
  E3: ["视觉张力", "Visual tension"]
};
const dimensionLabel = (dimension, lang) => (STYLE_DIMENSIONS[dimension] || DIMENSIONS[dimension])[lang === "en" ? 1 : 0];

function optionalRange(value, label) {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length !== 2 || !value.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || value[0] > value[1])
    throw new Error(label + " 必须是从小到大的两个 0–1 比例，或 null。");
  return value;
}

function parseContract(profile, locks) {
  const keys = Object.keys(STYLE_DIMENSIONS);
  const dimensions = new Set(locks.map(rule => rule.dimension));
  if (dimensions.size !== keys.length || locks.length !== keys.length || keys.some(id => !dimensions.has(id)))
    throw new Error("1.1 档案必须包含 13 个维度各一条。");
  const active = new Set(locks.filter(rule => !rule.tentative).map(rule => rule.dimension));
  const anchors = profile.anchors;
  if (!Array.isArray(anchors) || anchors.length !== Math.min(5, active.size) ||
      new Set(anchors).size !== anchors.length || anchors.some(id => !active.has(id)))
    throw new Error("风格锚点须为 5 条不同的可锁定规则，规则不足 5 条时列出全部可锁定项。");
  const parameters = profile.parameters;
  if (!parameters || !Array.isArray(parameters.palette)) throw new Error("缺少共享色彩与面积参数。");
  const palette = parameters.palette.map(({hex, role}) => {
    if (typeof hex !== "string" || !/^#[\dA-F]{6}$/i.test(hex) || !["ground", "primary", "secondary", "accent", "text"].includes(role))
      throw new Error("代表色需要有效的 HEX 及颜色用途。");
    return {hex:hex.toUpperCase(),role};
  });
  const exclusions = list(profile.exclusions, "exclusions", 0, bilingual);
  for (const rule of locks.filter(item => !item.tentative)) {
    if (exclusions.some(item => [item.zh, item.en].some((word, index) =>
      word.length >= (index ? 5 : 2) && [rule.zh, rule.en].some(text => text.toLowerCase().includes(word.toLowerCase())))))
      throw new Error(rule.dimension + " 含有档案标记的原题材文字，请改成可迁移的视觉描述。");
  }
  const bridge = Object.fromEntries(["color", "material", "space", "focus"].map(key =>
    [key, bilingual(profile.bridge?.[key], "bridge." + key)]));
  const sources = list(profile.sources || [], "sources", 0, (item, path) => {
    if (!/^REF-[1-4]$/.test(item?.id) || !/^[0-9a-f]{64}$/.test(item?.sha256)) throw new Error(path + " 来源编号或 SHA-256 无效。");
    return {id:item.id, sha256:item.sha256};
  });
  if (new Set(sources.map(item => item.id)).size !== sources.length) throw new Error("参考图编号重复。");
  return {anchors, parameters:{palette,
    negative_space:optionalRange(parameters.negative_space,"留白面积"),
    subject_area:optionalRange(parameters.subject_area,"主体面积")}, exclusions, bridge, sources};
}

function applyRuleRevision(profile, dimension, zh, en, shortZh) {
  const current = profile.locks.find(item => item.dimension === dimension);
  if (!current || current.tentative) throw new Error("请选一条已锁定规则。");
  const revised = {...current, ...bilingual({zh,en}, "修订规则"), evidence_kind:"user_requirement", ...(profile.schema_version === "1.1" ? {short_zh:cleanText(shortZh,"中文短规则")} : {})};
  return parseProfile(JSON.stringify({...profile, locks:profile.locks.map(item => item === current ? revised : item)}));
}

function adaptFormat(brief) {
  if (brief.kind !== "auto") return brief.kind || "general";
  if (brief.template) return "general";
  const subject = [brief.topic.zh, brief.topic.en].join(" ");
  if (/包装|礼盒|物料|packag|dieline/i.test(subject)) return "packaging";
  if (/信息图|数据|图鉴|导览|展板|infographic|statistics|data visualization/i.test(subject)) return "infographic";
  if (/界面|网页|交互|interface|website/i.test(subject)) return "interface";
  if (/字体|字形|lettering|typograph/i.test(subject)) return "type";
  if (/角色|人物|character|portrait/i.test(subject)) return "character";
  if (/空间|场景|场馆|interior|architecture|landscape/i.test(subject)) return "space";
  return "poster";
}

function seriesBriefs(brief, anchor, lines) {
  const frames = lines.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!anchor.trim() || frames.length < 2 || frames.length > 9)
    throw new Error("请填写系列共用内容，并逐行输入 2–9 张的内容。");
  return frames.map((frame, i) => ({...brief, series:{anchor:anchor.trim(), frame, index:i+1, count:frames.length}}));
}

"use strict";
(() => {
  const token = document.querySelector('meta[name="style-studio-token"]').content;
  const local = location.protocol === "http:" && location.hostname === "127.0.0.1" &&
    token !== "__STUDIO_TOKEN__";
  let configured = false;
  let busy = false;
  let artwork = null;
  let runningSeries = false;
  let stopAfterCurrent = false;
  let runRecord = null;
  let modelNames = null;
  let revisionProfile = null;

  async function request(route, body = {}) {
    const response = await fetch("/api/" + route, {
      method: "POST",
      headers: {"Content-Type": "application/json", "X-Style-Studio": token},
      body: JSON.stringify(body)
    }).catch(() => { throw new Error("无法连接本机程序。请检查启动窗口是否还开着。"); });
    const result = await response.json().catch(() => { throw new Error("本机程序返回了无法识别的内容。"); });
    if (!response.ok) throw new Error(result.error || "请求失败。");
    return result;
  }

  function syncControls() {
    $("connection-badge").textContent = local ? (configured ? "密钥已设置" : "待设置密钥") : "待启动本机程序";
    $("extract-live").disabled = !local || busy || references.length === 0;
    $("generate-live").disabled = !local || busy || !activeProfile || $("template").checked;
    $("download-art").disabled = !artwork;
    $("download-run").disabled = !runRecord?.completed.length || busy;
    $("export-task").disabled = !activeProfile || busy;
    $("revise-rule").disabled = busy || !activeProfile;
    $("series-fields").hidden = $("task-mode").value !== "expand";
    $("cancel-series").hidden = !runningSeries;
    $("cancel-series").disabled = stopAfterCurrent;
    $("connect").disabled = !local || busy;
    const label = $("task-mode").value === "expand" ? "生成系列图片" : "生成图片";
    if (!busy) $("generate-live").textContent = label;
    $("disconnect").disabled = !configured || busy;
    if (busy) {
      for (const id of ["lock", "unlock", "sample", "solar-demo", "import", "profile"]) $(id).disabled = true;
    }
  }

  function requireConnection(statusId) {
    if (configured) return true;
    $("connection-panel").open = true;
    $("api-key").focus();
    status(statusId, "请先在上方「模型连接」设置 API 密钥。", true);
    return false;
  }

  async function run(button, statusId, action) {
    if (busy || !requireConnection(statusId)) return;
    busy = true;
    const label = $(button).textContent;
    $(button).textContent = button === "extract-live" ? "正在分析参考图…" : "正在生成图片…";
    status(statusId, "请求已提交，等待模型返回。");
    syncControls();
    try {
      await action();
    } catch (error) {
      status(statusId, error.message, true);
    } finally {
      busy = false;
      $(button).textContent = label;
      render();
    }
  }

  function fileToDataURL(file) {
    const mime = /\.png$/i.test(file.name) ? "image/png" : /\.webp$/i.test(file.name) ? "image/webp" : "image/jpeg";
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataURL = String(reader.result);
        resolve("data:" + mime + ";base64," + dataURL.slice(dataURL.indexOf(",") + 1));
      };
      reader.onerror = () => reject(new Error("读取参考图失败，请重新添加。"));
      reader.readAsDataURL(file);
    });
  }

  function getBrief(template = false) {
    return {
      topic: {zh: $("topic-zh").value.trim(), en: $("topic-en").value.trim()},
      content: {zh: $("brief-zh").value.trim(), en: $("brief-en").value.trim()},
      kind: $("kind").value,
      delivery: $("ratio").value.trim(),
      task: $("task-mode").value,
      template
    };
  }

  $("connect").addEventListener("click", async () => {
    if (busy) return;
    const key = $("api-key").value.trim();
    $("api-key").value = "";
    if (!key) {
      status("connection-status", "请输入 API 密钥。", true);
      return;
    }
    busy = true;
    syncControls();
    try {
      configured = (await request("connect", {key})).configured;
      status("connection-status", "密钥已设置。可上传参考图并提取风格。");
      $("connection-panel").open = false;
    } catch (error) {
      status("connection-status", error.message, true);
    } finally {
      busy = false;
      render();
    }
  });

  $("disconnect").addEventListener("click", async () => {
    try {
      configured = (await request("disconnect")).configured;
      status("connection-status", "本次连接已清除。");
    } catch (error) {
      status("connection-status", error.message, true);
    }
    syncControls();
  });

  $("extract-live").addEventListener("click", () => {
    const sources = references.map(ref => ref.file);
    const prompt = $("extract").value;
    run("extract-live", "img-status", async () => {
      const {profile} = await request("extract", {prompt, images: await Promise.all(sources.map(fileToDataURL))});
      const normalized = JSON.stringify(profile, null, 2);
      try {
        activeProfile = parseProfile(normalized);
      } catch (error) {
        if (!activeProfile) {
          $("profile").value = normalized;
          $("archive-panel").open = true;
        }
        throw new Error("分析已返回，需要复核后再锁定。" + error.message +
          (activeProfile ? "仍保留先前档案。" : "请在风格档案中查看返回结果。"));
      }
      $("profile").value = JSON.stringify(activeProfile, null, 2);
      renderEvidence();
      status("profile-status", "已锁定 " + inForce(activeProfile).length + " 条风格规则。");
      status("img-status", "提取完成。填写新主题后即可出图。");
    });
  });

  function briefsFor(brief) {
    if (brief.template || brief.task !== "expand") return [brief];
    return seriesBriefs(brief, $("series-anchor").value, $("series-frames").value);
  }

  function taskArchive(profile, briefs) {
    return {style_id:fingerprint(profile), mode:briefs[0].template?"template":briefs[0].task,
      frames:briefs.map(brief => ({target:target(brief, "zh"), prompts:exportVariants(profile,brief)}))};
  }

  $("task-mode").addEventListener("change", render);

  $("export-task").addEventListener("click", () => {
    if (!activeProfile) return;
    try {
      const archive = taskArchive(activeProfile, briefsFor(getBrief($("template").checked)));
      saveFile(JSON.stringify(archive,null,2)+"\n",archive.style_id+"-task.json","application/json");
      status("generation-status", "已保存全部任务和四版提示词。");
    } catch (error) {
      status("generation-status",error.message,true);
    }
  });

  function downloadImage(item) {
    const link = document.createElement("a");
    link.href = item.src;
    link.download = item.name;
    document.body.append(link);
    link.click();
    link.remove();
  }

  async function readArtwork(png, theme, styleId, brief) {
    const src = "data:image/png;base64," + png;
    const image = new Image();
    image.src = src;
    await image.decode().catch(() => { throw new Error("模型返回的图片无法显示，请稍后再试。"); });
    const fileTheme = theme.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0,56) || "style";
    const suffix = brief.series ? "-frame-" + String(brief.series.index).padStart(2,"0") : "";
    return {src, name:fileTheme + "-" + styleId + suffix + ".png", width:image.naturalWidth, height:image.naturalHeight};
  }

  function presentArtwork(item, title, series) {
    artwork = item;
    const image = $("art");
    image.src = item.src;
    image.alt = title + "生成图";
    image.hidden = false;
    $("art-empty").hidden = true;
    $("art-label").textContent = title + " · " + item.width + " × " + item.height;
    if (series) {
      const frame = document.createElement("figure");
      const thumb = document.createElement("img");
      const caption = document.createElement("figcaption");
      const download = document.createElement("button");
      thumb.src = item.src;
      thumb.alt = title;
      thumb.loading = "lazy";
      caption.textContent = title;
      download.type = "button";
      download.textContent = "下载 PNG";
      download.addEventListener("click", () => downloadImage(item));
      frame.append(thumb, caption, download);
      $("series-gallery").append(frame);
    }
    syncControls();
  }

  $("generate-live").addEventListener("click", () => {
    if (!activeProfile || busy) return;
    const brief = getBrief();
    const theme = brief.topic.zh || brief.topic.en;
    if (!theme) {
      status("generation-status", "请先填写新主题，例如「冬至」。", true);
      $("topic-zh").focus();
      return;
    }
    let briefs;
    try {
      briefs = briefsFor(brief);
    } catch (error) {
      status("generation-status",error.message,true);
      return;
    }
    const withReference = $("generation-mode").value === "reference";
    const sources = withReference ? references.map(ref => ref.file) : [];
    if (withReference && !sources.length) {
      status("generation-status", "请添加参考图，或切换为「仅使用风格规则」。", true);
      return;
    }
    const size = $("generation-size").value;
    const profile = activeProfile;
    const archive = taskArchive(profile,briefs);
    run("generate-live", "generation-status", async () => {
      const images = await Promise.all(sources.map(fileToDataURL));
      runningSeries = briefs.length > 1;
      stopAfterCurrent = false;
      const gallery = $("series-gallery");
      gallery.replaceChildren();
      gallery.hidden = !runningSeries;
      runRecord = {...archive, timestamp:new Date().toISOString(), models:modelNames, size, quality:"medium",
        reference_files:sources.map(file=>file.name), image_input_mode:withReference?"reference":"prompt", completed:[], status:"running"};
      syncControls();
      try {
        for (const [i, frame] of briefs.entries()) {
          const title = frame.series ? "第 " + frame.series.index + " 张 · " + frame.series.frame : theme;
          const framing = isTransfer(frame) ? "采用目标载体的画幅与版式。" : "按画幅调整锁定的视觉规则。";
          const prompt = textExport(profile,frame,true) + "\n\n最终画布尺寸 " + size +
            " 像素。" + framing + "只输出完整成图。";
          status("generation-status","正在生成第 "+(i+1)+" / "+briefs.length+" 张。");
          const result = await request("generate", {prompt,size,images});
          const item = await readArtwork(result.png,theme,archive.style_id,frame);
          presentArtwork(item,title,runningSeries);
          runRecord.completed.push({index:i+1,file:item.name,width:item.width,height:item.height,request_prompt:prompt});
          if (stopAfterCurrent) break;
        }
        runRecord.status = runRecord.completed.length === briefs.length ? "completed" : "stopped";
        status("generation-status", "已生成 " + runRecord.completed.length + " / " + briefs.length + " 张，可下载 PNG。");
        if (matchMedia("(max-width: 820px)").matches) $("output-title").scrollIntoView({block:"start"});
      } catch (error) {
        runRecord.status = "error";
        runRecord.error = error.message;
        throw new Error("已生成 " + runRecord.completed.length + " / " + briefs.length + " 张。" + error.message);
      } finally {
        runningSeries = false;
        stopAfterCurrent = false;
      }
    });
  });

  $("cancel-series").addEventListener("click", () => {
    stopAfterCurrent = true;
    syncControls();
  });

  $("download-art").addEventListener("click", () => {
    if (artwork) downloadImage(artwork);
  });
  $("download-run").addEventListener("click", () => {
    if (runRecord) saveFile(JSON.stringify(runRecord,null,2)+"\n",runRecord.style_id+"-run.json","application/json");
  });

  function showRule() {
    const rule = activeProfile?.locks.find(item=>item.dimension === $("revise-dimension").value);
    $("revise-zh").value = rule?.zh || "";
    $("revise-en").value = rule?.en || "";
    $("revise-short").value = rule?.short_zh || "";
    $("revise-short-field").hidden = activeProfile?.schema_version !== "1.1";
  }
  $("revise-dimension").addEventListener("change", showRule);
  $("revise-rule").addEventListener("click", () => {
    if (busy || !activeProfile) return;
    const previous = fingerprint(activeProfile);
    try {
      activeProfile = applyRuleRevision(activeProfile,$("revise-dimension").value,$("revise-zh").value,$("revise-en").value,$("revise-short").value);
      $("profile").value = JSON.stringify(activeProfile,null,2);
      renderEvidence();
      render();
      status("revision-note",previous+" → "+fingerprint(activeProfile)+"。下载档案即可保留此版本。");
    } catch (error) {
      status("revision-note",error.message,true);
    }
  });
  document.addEventListener("style-change", () => {
    if (activeProfile === revisionProfile) return;
    revisionProfile = activeProfile;
    const ruleSelect = $("revise-dimension");
    const previous = ruleSelect.value;
    ruleSelect.replaceChildren();
    $("revise-panel").hidden = !activeProfile;
    if (!activeProfile) return;
    for (const rule of inForce(activeProfile)) {
      if ([...ruleSelect.options].some(option=>option.value === rule.dimension)) continue;
      ruleSelect.add(new Option(dimensionLabel(rule.dimension,"zh"),rule.dimension));
    }
    if ([...ruleSelect.options].some(option=>option.value === previous)) ruleSelect.value = previous;
    showRule();
  });

  document.addEventListener("style-change", syncControls);
  syncControls();
  if (!local) {
    $("connection-panel").open = true;
    status("connection-status", "请解压完整文件夹，并双击 Start_Style_Studio.bat 启动。");
  } else {
    request("status").then(result => {
      configured = result.configured;
      modelNames = {vision:result.vision_model,image:result.image_model};
      $("connection-panel").open = !configured;
      syncControls();
    }).catch(error => {
      $("connection-panel").open = true;
      status("connection-status", error.message, true);
    });
  }
})();

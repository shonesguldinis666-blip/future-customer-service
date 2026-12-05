"use strict";
let simulationReport = null, simulationStopped = false;
$("stopSimulation").onclick = () => { simulationStopped = true; $("simulationStatus").textContent = "当前请求结束后停止。"; };
$("simulate").onclick = async () => {
  if (running) return;
  busy(true); stopped = false; simulationStopped = false; simulationReport = null;
  $("stopSimulation").disabled = false; $("exportSimulation").disabled = true;
  $("simulationResults").textContent = ""; $("simulationStatus").textContent = "模拟中，仅使用虚拟顾客。";
  try {
    const fixture = sample(), status = await send({type:"YUSHU_BRAIN_STATUS"});
    if (!status.ok) throw new Error(errorText(status.error));
    const report = await core.shoppingSimulator.run({ profileId: $("persona").value,
      custom: $("customDialogue").value.split("\n").map(s => s.trim()).filter(Boolean).slice(0,10),
      limit: $("roundLimit").value, stopped: () => simulationStopped || stopped,
      respond: (message, turns) => turn(message, turns, fixture),
      onRound: row => {
        const el = document.createElement("div"); el.className = "case";
        el.textContent = `第${row.round}轮 顾客：${row.message}\n客服：${row.text || "需要人工核实"}\n处理：${actionLabel(row.action)}；${errorText(row.status)}；${row.elapsedMs}ms\n检查：${row.issues.join("；") || "未发现规则异常，仍需复核回答是否合适"}`;
        $("simulationResults").append(el);
      }
    });
    simulationReport = { ...report, model: status.settings.model, promptVersion: core.brain.VERSION, sample: fixture, at: new Date().toISOString() };
    $("simulationStatus").textContent = `${report.stopped ? "已停止" : "本场结束"}：${report.rows.length}轮，API请求尝试${report.calls}次，待复核问题${report.issues}项。${report.assessment}`;
  } catch (error) { $("simulationStatus").textContent = error.message; }
  finally { busy(false); $("stopSimulation").disabled = true; $("exportSimulation").disabled = !simulationReport; await refresh(); }
};
$("exportSimulation").onclick = () => {
  if (!simulationReport) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(simulationReport,null,2)], {type:"application/json"}));
  const link = document.createElement("a"); link.href = url; link.download = "yushu-shopping-simulation.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
};

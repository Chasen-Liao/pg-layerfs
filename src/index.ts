import { Component } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";

@Component({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "use-layerfs.card",
        title: "LayerFS",
        titleZh: "LayerFS 看板",
        descriptionZh:
          "在 PenguinHarness 中接入 LayerFS：提供可视化工作台看板（查看 Machines、Stores、Projects、分支时间线、Commit Diff、活跃 Workspaces、Call Log 与 Doctor 体检）以及配套的 Agent Skill。",
        shortDescription: "Manage LayerFS branches, sandboxes, and live agent activity.",
        shortDescriptionZh: "管理 LayerFS 分支、沙箱与 Agent 实时活动。",
        category: "software-development",
        icon: "icon.svg",
        quickStart: {
          prompt:
            "Inspect my local LayerFS stores, projects, and active workspaces, then summarize the current state and open the LayerFS workbench.",
          promptZh:
            "检查我本机的 LayerFS Store、项目与活跃 Workspace 状态，汇总当前情况并引导我打开 LayerFS 看板。",
          skills: ["layerfs"],
        },
      },
    ],
    "PluginLibraryModule.skills": [
      {
        id: "use-layerfs.skill.layerfs",
        name: "layerfs",
        path: "skills/layerfs",
      },
    ],
    "PluginLibraryModule.workbenches": [
      {
        id: "use-layerfs.workbench.layerfs",
        name: "layerfs",
        path: "workbenches/layerfs",
      },
    ],
  },
})
export class UseLayerfsPlugin {}

export default { modules: [UseLayerfsPlugin] } satisfies Plugin;

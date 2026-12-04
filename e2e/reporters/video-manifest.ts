import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/**
 * Gera um manifesto test -> vídeo para o relatório de evidências.
 *
 * O HTML do Playwright não expõe de forma simples o título do teste a partir do
 * nome da pasta em test-results (o nome é truncado). Este reporter grava o
 * título completo e o caminho do vídeo, e o publish_e2e_videos.py usa esse
 * manifesto para rotular cada vídeo com a funcionalidade exata testada.
 */
class VideoManifestReporter implements Reporter {
  private entries: Array<{ title: string; video: string; project: string; status: string }> = [];

  onTestEnd(test: TestCase, result: TestResult): void {
    const video = result.attachments.find((attachment) => attachment.name === "video" && attachment.path);
    if (!video?.path) return;

    const title = test
      .titlePath()
      .filter((part) => part && part !== test.parent.project()?.name)
      .join(" › ");

    this.entries.push({
      title,
      video: video.path,
      project: test.parent.project()?.name ?? "",
      status: result.status,
    });
  }

  onEnd(): void {
    const output = process.env.VIDEO_MANIFEST ?? "video-manifest.json";
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify(this.entries, null, 2), "utf8");
  }
}

export default VideoManifestReporter;

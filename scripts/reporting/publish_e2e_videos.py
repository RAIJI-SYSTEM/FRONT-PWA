#!/usr/bin/env python3
"""Publica o relatório Playwright e os vídeos E2E em reports/testes/e2e."""
import html
import json
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

DISPLAY = {
    "AVXAE-CORE-MONOLITH": "Monólito",
    "FRONT-PWA": "Front",
    "MESSAGE-SERVICE": "Message",
}

FRIENDLY = {
    "AVXAE-CORE-MONOLITH": {
        1: "Jornada completa: usuário, veículo, corrida, reserva e chat",
    },
    "MESSAGE-SERVICE": {
        1: "Jornada completa: grupo, membros, mensagens e exclusão",
    },
}

PAGE_LABELS = {
    "": "Tela raiz",
    "homepage": "Tela inicial",
    "corridas": "Corridas",
    "mural": "Mural",
    "mensagens": "Mensagens",
    "mensagens-conversa": "Mensagens — conversa",
    "perfil": "Perfil",
    "configuracoes": "Configurações",
    "recompensas": "Recompensas",
    "buscar": "Buscar",
    "notificacoes": "Notificações",
    "mais": "Mais",
    "login": "Login",
    "auth-callback": "Retorno do login",
    "privacidade": "Privacidade",
    "termos": "Termos",
    "admin-repasses": "Admin — repasses",
    "empresa": "Empresa",
    "empresa-detalhe": "Empresa — detalhe",
    "empresa-frete": "Empresa — frete",
    "empresa-frete-novo": "Empresa — novo frete",
    "encomenda": "Encomenda",
    "encomenda-nova": "Encomenda — nova",
    "encomenda-produto": "Encomenda — produto",
    "encomenda-pagamento": "Encomenda — pagamento",
    "encomenda-pagamento-status": "Encomenda — pagamento (status)",
    "viagem-nova": "Viagem — nova",
    "viagem-busca": "Viagem — busca",
    "viagem-pedido": "Viagem — pedido",
    "viagem-reserva": "Viagem — reserva",
    "viagem-pagamento": "Viagem — pagamento",
    "viagem-pagamento-status": "Viagem — pagamento (status)",
    "motorista": "Motorista",
    "motorista-cadastro": "Motorista — cadastro",
    "motorista-pedidos": "Motorista — pedidos",
    "motorista-fretes": "Motorista — fretes",
    "motorista-rotas": "Motorista — rotas",
    "motorista-rotas-nova": "Motorista — nova rota",
    "motorista-rotas-gerenciar": "Motorista — gerenciar rotas",
    "motorista-perfil": "Motorista — perfil",
    "motorista-repasses": "Motorista — repasses",
    "motorista-mensagens": "Motorista — mensagens",
    "motorista-notificacoes": "Motorista — notificações",
    "motorista-mais": "Motorista — mais",
}


def clean_name(name: str) -> str:
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", name)
    name = re.sub(r"-{2,}", "-", name).strip("-._")
    return name[:120] or "video"


def label_from_dir(name: str) -> str:
    lower = name.lower()
    is_journey = lower.startswith("journeys-") or lower.endswith("-journeys")
    if is_journey:
        role = lower.removeprefix("journeys-")
        if role.startswith("admin-"):
            if "admin-conversa" in role:
                return "Admin — conversa no chat e moderação"
            return "Jornada do admin — painel e moderação do chat"
        if role.startswith("empresa-"):
            if "convidar" in role or "equipe" in role:
                return "Empresa — equipe, código e convite"
            if "editar-nome" in role or "telefone" in role or "dados" in role:
                return "Empresa — dados cadastrais"
            return "Jornada da empresa — CNPJ, frete e chat"
        if role.startswith("motorista-"):
            if "persiste" in role or "veiculo" in role or "pix" in role or "chave" in role:
                return "Motorista — veículo e chave Pix"
            if "inicia-e-finaliza" in role or "gerenciar" in role:
                return "Motorista — gerenciar viagem (iniciar e finalizar)"
            return "Jornada do motorista — cadastro, rota, aceite e chat"
        if role.startswith("passageiro-"):
            if "busca-por" in role or "codigo" in role:
                return "Passageiro — perfil, configurações e busca por código"
            if "cancelamento" in role or "notifica" in role or "recompensa" in role:
                return "Passageiro — notificações, recompensas e cancelamento"
            return "Jornada do passageiro — login, busca, reserva e chat"
        return "Jornada E2E"
    if name.startswith("ui-") or "autenticar-no-keycloak" in lower:
        return "Login e navegação autenticada"
    match = re.search(r"-tela-(.*?)-pages$", name)
    slug = match.group(1) if match else ""
    if slug and slug in PAGE_LABELS:
        return PAGE_LABELS[slug]
    for key in ("viagem-pagamento-status", "encomenda-pagamento-status",
                "motorista-rotas-gerenciar"):
        if key in name:
            return PAGE_LABELS[key]
    if not slug and "tela--pages" in name:
        return PAGE_LABELS[""]
    text = slug or name
    text = text.replace("-", " ").replace("_", " ")
    text = re.sub(r"\s+", " ", text).strip()
    return text.capitalize() if text else "Vídeo E2E"


def video_duration(path: Path) -> float | None:
    """Duração em segundos (ffprobe); None se não for possível ler."""
    try:
        result = subprocess.run(
            [
                "ffprobe", "-v", "error", "-show_entries", "format=duration",
                "-of", "csv=p=0", str(path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        return float(result.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def format_duration(seconds: float | None) -> str:
    if not seconds:
        return ""
    if seconds < 60:
        return f"{seconds:.1f} s".replace(".", ",")
    minutes, rest = divmod(round(seconds), 60)
    return f"{minutes} min {rest:02d} s"


def main(repo: Path) -> None:
    repo_name = repo.name
    display = DISPLAY.get(repo_name, repo_name)
    src = repo / "e2e" / "playwright-report"
    dst = repo / "reports" / "testes" / "e2e"
    if not src.exists():
        print(f"{repo_name}: relatório Playwright não encontrado")
        return

    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)

    videos = sorted((repo / "e2e" / "test-results").glob("**/video.webm"))
    vdir = dst / "videos"
    vdir.mkdir(exist_ok=True)
    # O reporter video-manifest.ts grava o título completo de cada teste; o nome
    # da pasta em test-results é truncado e não serve para rotular com precisão.
    titles: dict[str, str] = {}
    manifest = repo / "e2e" / "video-manifest.json"
    if manifest.exists():
        try:
            for entry in json.loads(manifest.read_text(encoding="utf-8")):
                video = Path(entry["video"])
                title = entry.get("title") or ""
                # remove o prefixo "arquivo.spec.ts › " do título do Playwright
                title = re.sub(r"^[^›]+\.spec\.ts\s*›\s*", "", title)
                titles[video.parent.name] = title
        except (OSError, ValueError, KeyError, TypeError):
            titles = {}

    items = []
    total_seconds = 0.0
    for index, video in enumerate(videos, start=1):
        label = titles.get(video.parent.name) or FRIENDLY.get(repo_name, {}).get(index) or label_from_dir(video.parent.name)
        filename = f"{index:02d}-{clean_name(video.parent.name)}.webm"
        shutil.copyfile(video, vdir / filename)
        duration = video_duration(video)
        if duration:
            total_seconds += duration
        items.append((label, filename, duration))

    cards = "\n".join(
        f"<article><h2>{html.escape(label)}</h2>"
        f"<video controls playsinline preload='metadata' src='videos/{html.escape(filename)}'></video>"
        f"<p class='dur'>⏱ {html.escape(format_duration(duration))}</p>"
        f"<p><button class='fs' onclick=\"openFs('videos/{html.escape(filename)}')\">⛶ Tela cheia</button>"
        f"<a href='videos/{html.escape(filename)}'>Abrir vídeo em nova aba</a></p></article>"
        for label, filename, duration in items
    ) or "<p>Nenhum vídeo encontrado nesta execução.</p>"

    page = f"""<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<title>Vídeos E2E — {html.escape(display)}</title>
<style>
body{{font-family:system-ui,Arial,sans-serif;margin:2rem;background:#f9fafb;color:#111827}}
h1{{margin-bottom:.25rem}} .sub{{color:#4b5563}}
.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:1rem;margin-top:1.5rem}}
article{{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:1rem}}
h2{{font-size:.95rem;min-height:2.4em}} video{{width:100%;border-radius:8px;background:#000}}
.dur{{color:#059669;font-weight:700;margin:.5rem 0 0}}
a{{color:#1d4ed8;font-weight:600}}
.fs{{border:0;border-radius:999px;background:#0f172a;color:#fff;font:700 .9rem system-ui;padding:.55rem .9rem;cursor:pointer;margin-right:.75rem}}
#fs-overlay{{display:none;position:fixed;inset:0;z-index:99999;background:#000;align-items:center;justify-content:center}}
#fs-overlay.open{{display:flex}}
#fs-video{{width:100%;height:100%;background:#000}}
#fs-close{{position:absolute;top:16px;right:16px;z-index:2;border:0;border-radius:999px;background:#fff;color:#111;font-weight:700;padding:.6rem 1rem;cursor:pointer}}
</style>
<p><a href="index.html">← Relatório Playwright</a></p>
<h1>Vídeos E2E — {html.escape(display)}</h1>
<p class="sub">{len(items)} vídeo(s) · {html.escape(format_duration(total_seconds))} no total.</p>
<div class="grid">{cards}</div>
<div id="fs-overlay" aria-hidden="true">
  <button id="fs-close" onclick="closeFs()">Fechar ✕</button>
  <video id="fs-video" controls playsinline></video>
</div>
<script>
const overlay = document.getElementById('fs-overlay');
const fsVideo = document.getElementById('fs-video');
function openFs(src) {{
  fsVideo.src = src;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  fsVideo.play().catch(() => {{}});
  if (overlay.requestFullscreen) overlay.requestFullscreen().catch(() => {{}});
}}
function closeFs() {{
  fsVideo.pause();
  fsVideo.removeAttribute('src');
  fsVideo.load();
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {{}});
}}
document.addEventListener('keydown', (event) => {{ if (event.key === 'Escape') closeFs(); }});
</script>
</html>"""
    (dst / "videos.html").write_text(page, encoding="utf-8")
    print(f"{repo_name}: {len(items)} vídeo(s) publicados em {dst}")


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
    main(root)

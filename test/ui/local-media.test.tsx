import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaStore } from "@/services/mediaStore";
import type { Attachment } from "@/types/message";
import {
  forgetLocal,
  localMedia,
  rememberSent,
  resetLocalMediaForTests,
  restoreLocal,
  syncAttachments,
} from "@/features/messages/localMedia";
import MessageAttachments from "@/features/messages/components/attachments/MessageAttachments";

/** IndexedDB de mentira: o que o aparelho guardou */
function memoryStore() {
  const files = new Map<string, Blob>();
  const forgotten = new Set<string>();
  const store: MediaStore = {
    get: async (id) => files.get(id) ?? null,
    save: async (id, blob) => {
      forgotten.delete(id);
      files.set(id, blob);
    },
    forget: async (id) => {
      files.delete(id);
      forgotten.add(id);
    },
    isForgotten: async (id) => forgotten.has(id),
    unforget: async (id) => {
      forgotten.delete(id);
    },
  };
  return { store, files, forgotten };
}

const attachment = (over: Partial<Attachment> = {}): Attachment => ({
  id: "a1",
  type: "image",
  name: "foto.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 10,
  url: "https://s3.example/foto.jpg?X-Amz-Expires=900",
  expired: false,
  ...over,
});

let mem: ReturnType<typeof memoryStore>;
let fetchMock: ReturnType<typeof vi.fn>;
let seq = 0;

beforeEach(() => {
  mem = memoryStore();
  resetLocalMediaForTests(mem.store);
  // Corpo como Uint8Array (e não Blob do jsdom): o Response do Node/undici exige
  // um stream, que o Blob do jsdom não implementa.
  fetchMock = vi.fn(async () => new Response(new Uint8Array([0x62, 0x79, 0x74, 0x65, 0x73]), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = vi.fn(() => `blob:local-${++seq}`);
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cópias locais dos anexos do chat", () => {
  it("quem envia guarda o arquivo na hora, sem baixar do S3", async () => {
    await rememberSent("a1", new Blob(["meu"]));
    expect(localMedia("a1").status).toBe("local");
    expect(mem.files.has("a1")).toBe(true);
    await syncAttachments([attachment()]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("quem recebe baixa e guarda ao abrir a conversa", async () => {
    await syncAttachments([attachment()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(localMedia("a1")).toMatchObject({ status: "local" });
    expect(mem.files.has("a1")).toBe(true);
    // Abrir de novo não baixa outra vez
    await syncAttachments([attachment()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("depois que o S3 apaga (expirado), a cópia guardada continua aparecendo", async () => {
    mem.files.set("a1", new Blob(["guardado"]));
    await syncAttachments([attachment({ expired: true, url: "" })]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localMedia("a1").status).toBe("local");
  });

  it("expirado sem cópia: não tenta baixar", async () => {
    await syncAttachments([attachment({ expired: true, url: "" })]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localMedia("a1").status).toBe("missing");
  });

  it("download que falha fica como 'faltando' e não derruba nada", async () => {
    fetchMock.mockResolvedValueOnce(new Response("x", { status: 403 }));
    await syncAttachments([attachment()]);
    expect(localMedia("a1").status).toBe("missing");
    expect(mem.files.has("a1")).toBe(false);
  });

  it("apagar deste aparelho remove a cópia e não baixa de novo sozinho", async () => {
    await syncAttachments([attachment()]);
    await forgetLocal("a1");
    expect(localMedia("a1").status).toBe("forgotten");
    expect(mem.files.has("a1")).toBe(false);
    expect(mem.forgotten.has("a1")).toBe(true);

    // Mesmo reabrindo o app (estado em memória zerado), continua apagado
    resetLocalMediaForTests(mem.store);
    await syncAttachments([attachment()]);
    expect(localMedia("a1").status).toBe("forgotten");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("baixar de novo desfaz o apagar enquanto o arquivo ainda está no servidor", async () => {
    await forgetLocal("a1");
    await restoreLocal(attachment());
    expect(localMedia("a1").status).toBe("local");
    expect(mem.forgotten.has("a1")).toBe(false);
  });
});

describe("MessageAttachments com cópias locais", () => {
  it("mostra a imagem guardada mesmo com o anexo expirado no servidor", async () => {
    mem.files.set("a1", new Blob(["guardado"]));
    render(<MessageAttachments attachments={[attachment({ expired: true, url: "" })]} mine={false} />);
    const img = await screen.findByRole("img", { name: "foto.jpg" });
    expect(img.getAttribute("src")).toMatch(/^blob:local-/);
    expect(screen.queryByText(/expirado/)).not.toBeInTheDocument();
  });

  it("sem cópia e expirado: avisa que não foi baixado a tempo", async () => {
    render(<MessageAttachments attachments={[attachment({ expired: true, url: "" })]} mine={false} />);
    expect(await screen.findByText(/não foi baixado neste aparelho/)).toBeInTheDocument();
  });

  it("apagar pelo documento pede confirmação e mostra 'apagado deste aparelho'", async () => {
    const doc = attachment({ id: "d1", type: "document", name: "nota.pdf", mimeType: "application/pdf" });
    render(<MessageAttachments attachments={[doc]} mine={false} />);
    await waitFor(() => expect(localMedia("d1").status).toBe("local"));

    fireEvent.click(await screen.findByRole("button", { name: "Apagar nota.pdf deste aparelho" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    });
    expect(await screen.findByText(/apagado deste aparelho/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Baixar de novo" })).toBeInTheDocument();
  });
});

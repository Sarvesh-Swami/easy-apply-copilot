"""JobBERT skill extraction (runs on your graphics card when one is available).

Two open models by Mike Zhang et al., trained on job postings:
  jjzha/jobbert_knowledge_extraction  -> "knowledge": tools, languages, frameworks, methods (Python, RAG, AWS)
  jjzha/jobbert_skill_extraction      -> "skill": abilities and activities (deploying models, communication)
Both tag tokens B / I / O. The pipeline returns B and I pieces separately, so contiguous pieces are joined
here and the text is always cut from the original description (start/end offsets).

extract(text) -> list of {text, kind, score, start, end}
"""
import re

MODELS = {
    "knowledge": "jjzha/jobbert_knowledge_extraction",
    "skill": "jjzha/jobbert_skill_extraction",
}


class JobBert:
    def __init__(self, kinds=("knowledge", "skill"), device=None):
        import torch
        from transformers import pipeline
        if device is None:
            device = "cuda" if torch.cuda.is_available() else "cpu"
        if device == "cuda":
            try:                                          # the card is there, but can this PyTorch build actually run on it?
                import warnings
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    (torch.zeros(1, device="cuda") + 1).item()
            except Exception as e:
                print(f"  ! graphics card not usable with this PyTorch build ({str(e).splitlines()[0]}) - using the processor."
                      "\n    Run setup.bat again to install a PyTorch build for your card.")
                device = "cpu"
        self.device = device
        self.pipes = {}
        for kind in kinds:
            self.pipes[kind] = pipeline("token-classification", model=MODELS[kind], aggregation_strategy="first",
                                        device=0 if device == "cuda" else -1)
        self.names = {k: MODELS[k] for k in kinds}

    @staticmethod
    def _chunks(text, max_chars=900):
        """Lines (long lines cut at sentence ends), each well under the model's 512-token limit, with offsets."""
        out = []
        for m in re.finditer(r"[^\n]+", text):
            s, line = m.start(), m.group(0)
            if not line.strip():
                continue
            if len(line) <= max_chars:
                out.append((s, m.end()))
                continue
            for p in re.finditer(r"[^.!?;]+[.!?;]*", line):
                if p.group(0).strip():
                    out.append((s + p.start(), s + p.end()))
        return out

    def extract(self, text):
        chunks = self._chunks(text)
        pieces = [text[s:e] for s, e in chunks]
        spans = []
        for kind, pipe in self.pipes.items():
            if not pieces:
                break
            results = pipe(pieces, batch_size=16)
            for (cs, _ce), ents in zip(chunks, results):
                cur = None
                for e in sorted(ents, key=lambda x: x["start"]):
                    s, en, sc = cs + e["start"], cs + e["end"], float(e["score"])
                    joinable = cur and e["entity_group"] == "I" and s - cur["end"] <= 2
                    if joinable:
                        cur["end"] = en
                        cur["scores"].append(sc)
                    else:
                        if cur:
                            spans.append(cur)
                        cur = {"kind": kind, "start": s, "end": en, "scores": [sc]}
                if cur:
                    spans.append(cur)
        for sp in spans:
            sp["text"] = text[sp["start"]:sp["end"]]
            sp["score"] = round(min(sp.pop("scores")), 3)
        return spans

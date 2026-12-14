"""Local BGE-small-zh-v1.5, CLS pooling. Never call a hosted encoder."""
import os
import threading
import time
import logging
import re

ROUTES = {"/store/memory/" + name for name in ("import", "status", "enable", "search", "preview", "clear")}
folder = os.getenv("WEIZUO_MODEL")
wake = threading.Event()
lock = threading.Lock()
model = None
failed = False


def encode(texts):
    global model
    import numpy as np
    with lock:
        if model is None:
            import onnxruntime as ort
            from tokenizers import Tokenizer
            tok = Tokenizer.from_file(folder + "/tokenizer.json")
            tok.enable_padding()
            tok.enable_truncation(max_length=512)
            options = ort.SessionOptions()
            options.intra_op_num_threads = 2
            session = ort.InferenceSession(folder + "/model_quantized.onnx", options,
                                           providers=["CPUExecutionProvider"])
            model = tok, session
        tok, session = model
        batch = tok.encode_batch(texts)
        ids = np.array([x.ids for x in batch], dtype=np.int64)
        inputs = dict(input_ids=ids, attention_mask=np.array([x.attention_mask for x in batch], dtype=np.int64),
                      token_type_ids=np.zeros_like(ids))
        vectors = session.run(None, inputs)[0][:, 0, :]
        vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)
        return [str(v.tolist()) for v in vectors]


def index_batch(connect):
    with connect() as db:
        rows = db.execute("""SELECT record_id,part,excerpt FROM wz.embeddings
            WHERE embedding IS NULL ORDER BY record_id,part LIMIT 16""").fetchall()
    if not rows:
        return False
    vectors = encode([row[2] for row in rows])
    with connect() as db:
        db.cursor().executemany("""UPDATE wz.embeddings SET embedding=%s::vector
            WHERE record_id=%s AND part=%s AND excerpt=%s""",
            [(v,*row) for v,row in zip(vectors,rows)])
    return True


def worker(connect):
    global failed
    while True:
        try:
            if model is None:
                encode(["围坐"])
            more = index_batch(connect)
            failed = False
            if more:
                time.sleep(.02)
                continue
        except Exception as exc:
            failed = True
            logging.warning("Memory index unavailable: %s", type(exc).__name__)
        wake.wait(6 if failed else 15)
        wake.clear()


def request(db, path, body):
    room, role = scope = body["room"], body["role"]
    op = path.rsplit("/", 1)[1]
    if not folder:
        raise OSError("model disabled")
    if op not in ("search","preview"):
        db.execute("SELECT revision FROM wz.state WHERE id=1 FOR UPDATE")
    room_data = db.execute("""SELECT r.data FROM wz.rooms r JOIN wz.room_members m ON m.room_id=r.id
        WHERE r.id=%s AND m.character_id=%s""",scope).fetchone()
    if not room_data:
        raise ValueError()
    if op in ("search","preview"):
        chat = body["chat"]
        data = room_data[0]
        if ((data.get("access") or {}).get(role) or
                (((data.get("topics") or {}).get(chat) or [{}])[-1]).get("blank") or
                not db.execute("""SELECT 1 FROM wz.chat_imports i JOIN wz.conversations c ON c.room_id=i.room_id
                  WHERE i.room_id=%s AND character_id=%s AND (enabled OR %s) AND c.id=%s""",(*scope,op=="preview",chat)).fetchone()):
            return {"hits":[]}
        query = body["query"].strip()[:400]
        if len(query)<2 or failed:
            return {"hits":[],"enabled":True,"unavailable":failed}
        vector = encode([query])[0]
        rows = db.execute("""SELECT r.speaker,r.sent,e.excerpt,1-(embedding <=> %s::vector) score
            FROM wz.chat_records r JOIN wz.embeddings e ON e.record_id=r.id
            WHERE room_id=%s AND character_id=%s AND embedding IS NOT NULL
            ORDER BY score DESC LIMIT 10""",(vector,*scope)).fetchall()
        hits = []
        for who, sent, text, score in rows:
            if score < .56 or len(hits)>=3 or any(h["text"] == text[:140] for h in hits):
                continue
            hits.append(dict(who=who,time=sent[:19],text=text[:140]))
        return {"hits":hits,"enabled":True}
    added = 0
    if op == "import":
        rows = body["rows"]
        if not isinstance(rows,list) or not 1<=len(rows)<=500:
            raise ValueError()
        db.execute("INSERT INTO wz.chat_imports VALUES(%s,%s,false) ON CONFLICT DO NOTHING",scope)
        parts = []
        for r in rows:
            raw, text = r["raw"], r["text"]
            if (r["who"] not in ("我","对方") or not re.fullmatch("[a-z0-9]{14}",r["hash"]) or
                    not isinstance(raw,str) or not isinstance(text,str) or not text or len(r["time"])>100):
                raise ValueError()
            new = db.execute("""INSERT INTO wz.chat_records(room_id,character_id,fingerprint,speaker,sent,original,redacted)
                VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
                (*scope,r["hash"],r["who"],r["time"],raw,text)).fetchone()
            if new:
                added += 1
                parts.extend((new[0],i//120,text[i:i+140]) for i in range(0,len(text),120) if not i or i+20<len(text))
        if parts:
            db.cursor().executemany("INSERT INTO wz.embeddings(record_id,part,excerpt) VALUES(%s,%s,%s)",parts)
        return {"added":added}
    if op == "clear":
        db.execute("DELETE FROM wz.chat_imports WHERE room_id=%s AND character_id=%s",scope)
    if op == "enable":
        db.execute("UPDATE wz.chat_imports SET enabled=%s WHERE room_id=%s AND character_id=%s",
                   (body["enabled"] is True,*scope))
    row = db.execute("""SELECT count(distinct r.id),count(e.part),count(e.embedding),bool_or(i.enabled)
        FROM wz.chat_imports i JOIN wz.chat_records r USING(room_id,character_id)
        JOIN wz.embeddings e ON e.record_id=r.id WHERE room_id=%s AND character_id=%s""",scope).fetchone()
    return dict(records=row[0],parts=row[1],ready=row[2],enabled=bool(row[3]),failed=failed)

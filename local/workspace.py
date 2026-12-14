"""Transactional workspace. Only changed storage keys cross the HTTP boundary."""
import re
from psycopg.types.json import Jsonb

ROLES = "weizuo.roles"
CHATS = "weizuo.conversations"
KEY = re.compile(r"weizuo\.(roles|conversations|appointments|chat(?:\..+)?|(?:dm|whisper|usage|notebooks|meeting|models|chair|spent)\..+)")


def read(db):
    result = dict(db.execute("SELECT key,data FROM wz.settings"))
    result[ROLES] = [x for x, in db.execute("SELECT data FROM wz.characters ORDER BY pos")]
    rooms = {k:dict(v, members=[], facts=[], chatProfiles={})
             for k,v in db.execute("SELECT id,data FROM wz.rooms ORDER BY pos")}
    for room, member in db.execute("SELECT room_id,character_id FROM wz.room_members ORDER BY pos"):
        rooms[room]["members"].append(member)
    for room, fact in db.execute("SELECT room_id,data FROM wz.memories ORDER BY pos"):
        rooms[room]["facts"].append(fact)
    for room, role, profile in db.execute("SELECT * FROM wz.character_profiles"):
        rooms[room]["chatProfiles"][role] = profile
    result[CHATS] = dict(rooms=list(rooms.values()),
        selected=db.execute("SELECT selected FROM wz.state").fetchone()[0],
        items=[x for x, in db.execute("SELECT data FROM wz.conversations ORDER BY pos")])
    for table in ("messages", "token_usage"):
        for key, value in db.execute(f"SELECT thread,data FROM wz.{table} ORDER BY thread,pos"):
            result.setdefault(key, []).append(value)
    return result


def write(db, changes):
    if not isinstance(changes, dict) or not changes or not all(map(KEY.fullmatch,changes)):
        raise ValueError()
    for key,value in changes.items():
        if key == ROLES:
            if not value:
                raise ValueError()
            db.execute("DELETE FROM wz.characters")
            db.cursor().executemany("INSERT INTO wz.characters VALUES(%s,%s,%s)",
                [(v["id"],i,Jsonb(v)) for i,v in enumerate(value)])
        elif key == CHATS:
            if not value["rooms"] or not value["items"]:
                raise ValueError()
            db.execute("UPDATE wz.state SET selected=%s", (value["selected"],))
            db.execute("DELETE FROM wz.rooms")
            for i,r in enumerate(value["rooms"]):
                rid = r["id"]
                members, facts, profiles = r.pop("members"), r.pop("facts",[]), r.pop("chatProfiles",{})
                db.execute("INSERT INTO wz.rooms VALUES(%s,%s,%s)",(rid,i,Jsonb(r)))
                db.cursor().executemany("INSERT INTO wz.room_members VALUES(%s,%s,%s)",
                    [(rid,j,m) for j,m in enumerate(members)])
                db.cursor().executemany("INSERT INTO wz.memories VALUES(%s,%s,%s)",
                    [(rid,j,Jsonb(m)) for j,m in enumerate(facts)])
                db.cursor().executemany("INSERT INTO wz.character_profiles VALUES(%s,%s,%s)",
                    [(rid,k,Jsonb(p)) for k,p in profiles.items()])
            db.cursor().executemany("INSERT INTO wz.conversations VALUES(%s,%s,%s,%s)",
                [(v["id"],v["roomId"],i,Jsonb(v)) for i,v in enumerate(value["items"])])
        elif key.startswith(("weizuo.chat","weizuo.dm.","weizuo.whisper.","weizuo.usage.")):
            table = "token_usage" if key.startswith("weizuo.usage.") else "messages"
            if value is not None and not isinstance(value,list):
                raise ValueError()
            values = value or []
            db.execute(f"DELETE FROM wz.{table} WHERE thread=%s AND pos >= %s",(key,len(values)))
            if values:
                db.execute(f"""INSERT INTO wz.{table} AS t
                    SELECT %s, ord-1, item FROM jsonb_array_elements(%s::jsonb) WITH ORDINALITY a(item,ord)
                    ON CONFLICT(thread,pos) DO UPDATE SET data=excluded.data WHERE t.data IS DISTINCT FROM excluded.data""",
                    (key,Jsonb(values)))
        elif value is None:
            db.execute("DELETE FROM wz.settings WHERE key=%s",(key,))
        else:
            db.execute("INSERT INTO wz.settings VALUES(%s,%s) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
                       (key,Jsonb(value)))


def request(db, path, body):
    rev = db.execute("SELECT revision FROM wz.state WHERE id=1 FOR UPDATE").fetchone()[0]
    if path == "/store/write":
        if body["revision"] != rev:
            return None
        changes = body["changes"]
        if not rev and not (ROLES in changes and CHATS in changes):
            raise ValueError()
        write(db, changes)
        if CHATS in changes or ROLES in changes:
            db.execute("""DELETE FROM wz.chat_imports i WHERE
                NOT EXISTS (SELECT 1 FROM wz.rooms WHERE id=i.room_id) OR
                NOT EXISTS (SELECT 1 FROM wz.characters WHERE id=i.character_id)""")
            db.execute("""UPDATE wz.chat_imports i SET enabled=false WHERE enabled AND NOT EXISTS (
                SELECT 1 FROM wz.room_members m WHERE m.room_id=i.room_id AND m.character_id=i.character_id)""")
        rev = db.execute("UPDATE wz.state SET revision=revision+1 RETURNING revision").fetchone()[0]
    result = {"revision":rev}
    if path == "/store/read" and rev:
        result["values"] = read(db)
    return result

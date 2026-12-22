import base64
import hashlib
import json
import os
import secrets
from pathlib import Path
from uuid import uuid4

from cryptography.fernet import Fernet
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
STATE = ROOT / ".state"
STATE.mkdir(exist_ok=True)
key = os.getenv("DATA_KEY")
if not key:
    keyfile = STATE / "encryption.key"
    if not keyfile.exists():
        with keyfile.open("xb") as out:
            out.write(Fernet.generate_key())
    key = keyfile.read_bytes()
cipher = Fernet(key)
db = create_engine(os.getenv("DATABASE_URL") or f"sqlite:///{STATE / 'local.db'}")


def migrate():
    with db.begin() as con:
        for statement in (ROOT / "migrations/001.sql").read_text().split(";"):
            if statement.strip():
                con.execute(text(statement))


def encrypt(data):
    return cipher.encrypt(json.dumps(data).encode()).decode()


def decrypt(blob):
    return json.loads(cipher.decrypt(blob.encode()))


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password(value, salt):
    return base64.b64encode(hashlib.scrypt(value.encode(), salt=bytes.fromhex(salt), n=32768, r=8, p=1, maxmem=64 << 20)).decode()


def save(uid, kind, data, key=None):
    key = key or uuid4().hex
    with db.begin() as con:
        con.execute(text("""INSERT INTO records(owner,kind,id,payload) VALUES (:u,:k,:i,:p)
        ON CONFLICT(owner,kind,id) DO UPDATE SET payload=excluded.payload"""),
                    dict(u=uid,k=kind,i=key,p=encrypt(data)))
    return key


def records(uid, kind, key=None):
    sql = "SELECT id,payload FROM records WHERE owner=:u AND kind=:k"
    if key is not None:
        sql += " AND id=:i"
    with db.connect() as con:
        return [dict(decrypt(row.payload), id=row.id) for row in con.execute(text(sql),dict(u=uid,k=kind,i=key))]


def document_bytes(uid, key, content=None):
    bucket = os.getenv("S3_BUCKET")
    path = f"{uid}/{key}"
    if bucket:
        import boto3
        client = boto3.client("s3",endpoint_url=os.getenv("S3_ENDPOINT_URL") or None)
        if content is None:
            return cipher.decrypt(client.get_object(Bucket=bucket, Key=path)["Body"].read())
        client.put_object(Bucket=bucket,Key=path,Body=cipher.encrypt(content))
    else:
        folder = STATE / "documents" / uid
        folder.mkdir(parents=True, exist_ok=True)
        if content is None:
            return cipher.decrypt((folder / key).read_bytes())
        (folder / key).write_bytes(cipher.encrypt(content))


#!/usr/bin/env python3
"""Local-only EBS PDF extraction. Requires PyMuPDF (pip install pymupdf).
Output contains copyrighted material. Keep it on your device; never commit it.
The importer labels all output as unverified raw extraction.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
try:
    import pymupdf
except ImportError:
    sys.exit("PyMuPDF is required. Install it in a virtual environment: python3 -m venv ~/.ebs-venv && ~/.ebs-venv/bin/python -m pip install pymupdf")

PATTERN = re.compile(r"^(Ch1|Ch2|Pe|Spk|Lc|Ew|Jp1)(20\d{2})(0[1-9]|1[0-2])_(\d{2,3})\.pdf$", re.I)
PREFIXES = {"ch1":"Ch1","ch2":"Ch2","pe":"Pe","spk":"Spk","lc":"Lc","ew":"Ew","jp1":"Jp1"}
HEADINGS = {
    "ch1":["학습 목표","단어 익히기","오늘의 대화","어법 포인트","고수가 되는 지름길","표현 한 걸음 더"],
    "ch2":["生词","课文","본문 해설","본문 해석","怎么说? 这么说!","心灵鸡汤"],
    "pe":["POWER Warm-up","POWER Expressions","POWER Dialog","POWER Article","POWER Note","POWER Pattern"],
    "spk":["BRAINSTORMING","Speech Practice","STUDY GROUP QUESTIONS","KEY EXPRESSIONS","Pattern Practice","Dialogue Practice"],
    "lc":["KEY PHRASE PREVIEW","Listening check-up","Listening PRACTICE / PART 01","Listening PRACTICE / PART 02","Listening PRACTICE / PART 03","KEY PHRASES","COMPREHENSION QUESTIONS"],
    "ew":["핵심 단어 살펴보기","오늘의 핵심 표현","핵심 문장 미리보기","오늘의 도전 문장","핵심 단어","주요 표현","오늘의 어순 영작","정답 확인 및 낭독","이런 느낌","입으로 하는 영작"],
    "jp1":["오늘의 집중 코어","코어 복기","핵심 단어 1200 시작","단어 싹 틔우기","문장 키우기","오늘의 문장 확장","오늘의 문장 재료","바로 꺼내 쓰는 일본어","가타카나 조각 모음"]
}
def norm(s):
    return re.sub(r"\s+","",s).casefold()
def split_page(text, course, page):
    # Identify only headings actually present as standalone extracted lines.
    candidates={norm(h):h for h in HEADINGS[course]}
    blocks=[]
    current="원문 자동 추출"
    buf=[]
    def flush():
        content="\n".join(buf).strip()
        if content:
            blocks.append({"key":f"raw-p{page}-{len(blocks)}","page":page,"section":current,"sourceHeading":current,"text":content,"kind":"raw","verified":False})
    for line in text.splitlines():
        heading=candidates.get(norm(line))
        if heading:
            flush()
            current=heading
            buf=[]
        else:
            buf.append(line)
    flush()
    return blocks
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folder",nargs="?",default=".")
    ap.add_argument("--output",default="EBS_학습데이터.json")
    args=ap.parse_args()
    root=Path(args.folder).expanduser().resolve()
    out=Path(args.output).expanduser().resolve()
    if not root.is_dir():sys.exit(f"Folder not found: {root}")
    previous={}
    if out.exists():
        try:
            old=json.loads(out.read_text(encoding="utf-8"))
            if old.get("schema")=="ebs-study-v1":
                previous={f["filename"]:f for f in old["files"]}
        except (OSError,ValueError,KeyError,TypeError):
            pass
    rows=[];issues=[];seen=set();reused=0;new=0
    for f in sorted(root.rglob("*")):
        if not f.is_file() or f.suffix.lower()!=".pdf":continue
        m=PATTERN.fullmatch(f.name)
        if not m:
            issues.append({"path":str(f.relative_to(root)),"reason":"unknown filename format"})
            continue
        course=m[1].lower()
        name=f"{PREFIXES[course]}{m[2]}{m[3]}_{m[4]}.pdf"
        if name in seen:
            issues.append({"path":str(f.relative_to(root)),"reason":"duplicate lesson filename; compare manually"})
            continue
        try:
            digest=hashlib.sha256(f.read_bytes()).hexdigest()
            rel=str(f.relative_to(root))
            prior=previous.get(name)
            if prior and prior.get("sha256")==digest:
                rows.append(dict(prior,relativePath=rel));reused+=1;seen.add(name);continue
            notes=[];unread=[]
            with pymupdf.open(f) as doc:
                count=len(doc)
                for i,p in enumerate(doc,1):
                    txt=p.get_text("text",sort=True).strip()
                    if not txt:
                        unread.append(i)
                        continue
                    notes.extend(split_page(txt,course,i))
            rows.append({"filename":name,"relativePath":rel,"sha256":digest,"pageCount":count,"notes":notes,"unreadPages":unread})
            if unread:issues.append({"path":rel,"reason":"image/manual verification needed","pages":unread})
            seen.add(name);new+=1
        except Exception as exc:
            issues.append({"path":str(f.relative_to(root)),"reason":str(exc)})
    result={"schema":"ebs-study-v1","files":rows,"issues":issues,"summary":{"files":len(rows),"pages":sum(x["pageCount"] for x in rows),"reused":reused,"extracted":new,"missingSinceLastScan":sorted(set(previous)-seen)}}
    temp=out.with_suffix(out.suffix+".tmp")
    temp.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    temp.replace(out)
    print(json.dumps(result["summary"],ensure_ascii=False,indent=2))
    print(f"Output: {out} | Issues: {len(issues)} | Raw extraction only; no content verification.")
if __name__=="__main__":main()

"use strict";

(() => {
  const REVIEW_KEY = "ebs_expression_review_v1";
  const NOTE_KEY = "ebs_study_notes_v5";
  const PROGRESS_KEY = "ebs_study_tracker_v1";
  const LEGACY_KEYS = [4, 3, 2, 1].map(version => `ebs_study_notes_v${version}`);
  const COURSES = [
    ["ch1", "초급 중국어", "zh", "zh-CN"], ["ch2", "중급 중국어", "zh", "zh-CN"],
    ["pe", "Power English", "en", "en-US"], ["spk", "입이 트이는 영어", "en", "en-US"],
    ["lc", "귀가 트이는 영어", "en", "en-US"], ["ew", "Easy Writing", "en", "en-US"],
    ["jp1", "초급 일본어", "jp", "ja-JP"]
  ].map(([id, name, lang, locale]) => ({ id, name, lang, locale }));
  const PAPER = Array.from({length: 14}, (_, index) => {
    const episode = String(index + 1).padStart(2, "0");
    return {key: `ch1_2612:12월_${episode}강`, course:"ch1", issue:"202612", episode, paper:true};
  });
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const record = value => value && typeof value === "object" && !Array.isArray(value);
  const normalize = value => String(value ?? "").normalize("NFC");
  const monthName = value => `${value.slice(0, 4)}년 ${Number(value.slice(4))}월`;
  const cmp = (a, b) => a.localeCompare(b, "ko");
  const complete = value => value?.status ? value.status === "complete" :
    Boolean((value?.audio || value?.pdf) && !value?.missed);
  const missed = value => value?.status ? value.status === "missed" : Boolean(value?.missed);
  const lessonLabel = doc => `${COURSES.find(course => course.id === doc.course).name} ${Number(doc.issue.slice(4))}월 ${doc.episode}강`;
  const signatureFields = ["id", "lesson", "section", "keyword", "zh", "pinyin", "source",
    "exampleZh", "example", "createdAt"];
  function fingerprint(note) {
    const fields = note.origin ? [...signatureFields,"origin","docKey","original","pronunciation","meaning"] : signatureFields;
    const value = JSON.stringify(fields.map(key => note[key] ?? ""));
    let left = 2166136261, right = 0x9e3779b9;
    for (let i = 0; i < value.length; i++) {
      left = Math.imul(left ^ value.charCodeAt(i), 16777619);
      right = Math.imul(right ^ value.charCodeAt(i), 2246822519);
    }
    return `${value.length}:${left >>> 0}:${right >>> 0}`;
  }
  function migrateNotes(storage, known) {
    const saved = load(storage, NOTE_KEY);
    if (record(saved) && Array.isArray(saved.notes) && Array.isArray(saved.archive)) return saved;
    return collectNotes(LEGACY_KEYS.flatMap(key => {
      const value = load(storage, key);
      return Array.isArray(value) ? value : [];
    }), known);
  }
  function collectNotes(input, known) {
    const notes = [], archive = [], seen = new Set();
    for (const note of input) {
      if (!record(note)) continue;
      const fingerprintValue = fingerprint(note);
      if (seen.has(fingerprintValue)) continue;
      seen.add(fingerprintValue);
      const knownId = own(known, String(note.id));
      const ambiguous = /^\d+$/.test(String(note.id)) && Number(note.id) < 100000;
      if (!note.origin && (knownId || ambiguous)) {
        const archivedReason = known[note.id] === fingerprintValue ? "이전 기본 노트" :
          knownId ? "이전 기본 ID · 수정 여부 확인" : "이전 노트 · 작성자 확인 필요";
        archive.push({...note, archivedReason});
      } else {
        notes.push(note);
      }
    }
    return {notes, archive};
  }
  function load(storage, key) {
    try { return JSON.parse(storage.getItem(key)); } catch { return null; }
  }
  function mergeProgress(current, incoming) {
    if (!record(incoming)) throw new Error("진도 형식을 확인해 주세요.");
    const result = Object.assign(Object.create(null), current);
    for (const [key, value] of Object.entries(incoming)) {
      if (!/^(?:ch1(?:_2612)?|ch2|pe|spk|lc|ew|jp1):[^:/\\]+$/.test(key) || !record(value)) continue;
      const old = result[key];
      if (!old) { result[key] = value; continue; }
      const keepDone = complete(old) || complete(value);
      result[key] = {...value, ...old,
        audio: Boolean(old.audio || value.audio), pdf: Boolean(old.pdf || value.pdf),
        missed: !keepDone && Boolean(old.missed || value.missed),
        broadcastListened: own(old,"broadcastListened") ? old.broadcastListened : value.broadcastListened,
        pdfSections: {...value.pdfSections, ...old.pdfSections}};
      // Preserve non-empty conflicting older memo text as recovery data.
      for (const field of ["memo", "memoZh"]) {
        if (!old[field] && value[field]) result[key][field] = value[field];
        else if (old[field] && value[field] && old[field] !== value[field]) {
          result[key].recoveredMemos = [...new Set([...(Array.isArray(old.recoveredMemos) ? old.recoveredMemos : []), value[field]])];
        }
      }
    }
    return result;
  }
  const clockMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const overlaps = (start, end, busy) => busy.some(slot => start < slot.end && end > slot.start);
  function alternateSlot(start, end, busy, reserved = []) {
    const duration = end - start;
    if (start < 0 || duration <= 0) return null;
    const possible = [];
    for (let t = 7 * 60; t + duration <= 22 * 60; t += 10) {
      if (!overlaps(t, t + duration, busy) && !overlaps(t, t + duration, reserved)) {
        possible.push(t);
      }
    }
    return possible.sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b)[0] ?? null;
  }
  function weekStart(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(date);
    const read = key => Number(parts.find(part => part.type === key).value);
    const day = new Date(Date.UTC(read("year"), read("month") - 1, read("day")));
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return day.toISOString().slice(0, 10);
  }
  function seoulDay(now = new Date()) {
    const civil = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return civil.toISOString().slice(0, 10);
  }
  function scheduleReview(previous, grade, today = seoulDay()) {
    const old = previous?.interval || 0;
    const intervals = {hard:1, again:Math.max(2,Math.round(old * 1.3)), easy:Math.max(4,Math.round(old * 2))};
    if (!own(intervals,grade)) throw new Error("복습 결과를 선택해 주세요.");
    const interval = Math.min(90,intervals[grade]);
    const date = new Date(today + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + interval);
    return {...previous, grade, interval, due:date.toISOString().slice(0,10), lastRated:today};
  }
  function localFeedback(rule, value) {
    const sentence = value.trim();
    if (!sentence) return "먼저 직접 만든 문장을 입력하세요.";
    if (rule === "instead") {
      const match = sentence.match(/\binstead of\s+([a-z]+)/i);
      if (!match) return "instead of 뒤에 포기한 선택을 붙였는지 확인해 보세요.";
      const alternatives = {
        "take a taxi":"taking a taxi", "make a call":"making a call",
        "schedule a meeting":"scheduling a meeting", "send a message":"sending a message",
        "buy new supplies":"buying new supplies", "plan everything":"planning everything"
      };
      const tail = sentence.slice(match.index + match[0].length - match[1].length);
      const phrase = Object.keys(alternatives).find(value => new RegExp("^" + value + "\\b","i").test(tail));
      if (phrase) {
        const draft = sentence.slice(0,sentence.length - tail.length) + alternatives[phrase] + tail.slice(phrase.length);
        return "동작을 넣을 때는 -ing형을 씁니다. 수정 예시 · " + draft;
      }
      return "instead of를 확인했습니다. 뒤의 내용이 명사나 -ing 형태이고, 앞의 행동과 대비되는지 살펴보세요.";
    }
    if (rule === "loveWhen") {
      return /\blove when\s+\S+\s+\S+/i.test(sentence)
        ? "love when 뒤에 내용이 있습니다. 뒤의 절에 주어와 동사가 모두 있는지 읽어 보세요."
        : "I love when 다음에 누가 무엇을 하는지 주어와 동사를 넣어 보세요.";
    }
    if (rule === "yihou") {
      return /\S+以后[，,]?\s*\S+/.test(sentence)
        ? "以后의 앞뒤를 확인했습니다. 먼저 일어난 일과 다음 행동의 순서가 의도와 같은지 확인해 보세요."
        : "먼저 하는 동작을 以后 앞에, 그다음 할 행동을 뒤에 놓아 보세요.";
    }
    if (rule === "usedTo") {
      return /\bused to\s+\S+/i.test(sentence)
        ? "used to 다음에 동사원형을 썼는지 확인해 보세요. be used to + -ing는 ‘~에 익숙하다’라는 다른 구조입니다."
        : "이전의 습관을 묘사하려면 used to 다음에 동사원형을 붙여 보세요.";
    }
    if (rule === "guolai") {
      return /[\p{Script=Han}]过来/u.test(sentence)
        ? "过来가 들어 있습니다. 동작이 말하는 사람 쪽으로 향하는지 확인해 보세요."
        : "화자 쪽으로 오는 동작을 말하려면 동작 뒤에 过来를 붙여 보세요.";
    }
    if (rule === "pivotal") {
      return /\bpivotal moment\b/i.test(sentence)
        ? "pivotal moment가 들어 있습니다. 무엇에 중요한 전환점인지 한 가지 더 붙여 보세요."
        : "어떤 일이 전환점이었는지 먼저 말하고 pivotal moment를 넣어 보세요.";
    }
    if (rule === "datta") {
      return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]だった/u.test(sentence)
        ? "だった 앞에 말하려는 신분이나 대상을 나타내는 명사가 왔는지 확인해 보세요."
        : "과거 상태를 보통체로 말하려면 명사 뒤에 だった를 붙여 보세요.";
    }
    if (rule === "signUp") {
      return /\bsign(?:ed|s|ing)?\s+.+?\s+up for\b/i.test(sentence)
        ? "등록할 사람과 프로그램의 위치가 보입니다. 시제와 전치사를 한 번 더 확인해 보세요."
        : "다른 사람을 등록시키려면 sign과 up 사이에 사람을, for 뒤에 활동을 넣어 보세요.";
    }
    return "이 카드에는 자동 점검 규칙이 없습니다. 카드의 원문이나 예문과 어순을 대조해 보세요.";
  }
  Object.assign(globalThis, {EbsStudy: {COURSES, PAPER, NOTE_KEY, PROGRESS_KEY, REVIEW_KEY, own, record, normalize,
    cmp, monthName, complete, missed, lessonLabel, fingerprint, migrateNotes, collectNotes, mergeProgress,
    load, clockMinutes, overlaps, alternateSlot, weekStart, seoulDay, scheduleReview, localFeedback}});
})();

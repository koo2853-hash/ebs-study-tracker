"use strict";

(() => {
  const S = EbsStudy;
  const $ = id => document.getElementById(id);
  const groups = new Map(S.COURSES.map(course => [course.id, course]));
  const known = JSON.parse($("legacy-signatures").textContent);
  const storage = window.localStorage;
  const localServer = location.protocol === "http:" && location.hostname === "127.0.0.1";
  const publicSite = location.origin === "https://koo2853-hash.github.io";
  const bridgeBase = "http://127.0.0.1:8767";
  const bridgeKey = "ebs_device_pairing_v1";
  const validToken = value => /^[A-Za-z0-9_-]{43}$/.test(value || "");
  let bridgeToken = publicSite ? storage.getItem(bridgeKey) : null;
  if (publicSite && location.hash.startsWith("#bridge=")) {
    const token = new URLSearchParams(location.hash.slice(1)).get("bridge");
    history.replaceState(null,"",location.pathname + location.search);
    if (validToken(token)) {
      bridgeToken = token;
      storage.setItem(bridgeKey,token);
    }
  }
  const connectedSource = () => localServer || validToken(bridgeToken);
  const api = (path,options = {}) => localServer ? fetch(path,options) :
    fetch(bridgeBase + path,{...options, cache:"no-store", credentials:"omit", redirect:"error",
      referrerPolicy:"no-referrer",targetAddressSpace:"loopback",
      headers:{...options.headers,"X-EBS-Bridge":bridgeToken}});
  const localPreview = location.protocol === "file:" && Boolean($("local-library").textContent.trim());
  const preview = localPreview ? JSON.parse($("local-library").textContent) : null;
  const WEEK_KEY = "ebs_slot_status_v3";
  let coachAvailable = false;
  let checkingCoach = false;
  const readProgress = () => Object.assign(Object.create(null), S.load(storage,S.PROGRESS_KEY) || {});
  let progress = readProgress();
  let progressBaseline = JSON.parse(JSON.stringify(progress));
  const VAULT_KEY = "ebs_note_vault_v1";
  let notes = S.migrateNotes(storage, known);
  let library = {documents:[], samples:[], designated:[], recommendations:[], transcripts:{}, lessonNotes:{}, stats:{files:0,pages:0}};
  let reviews = Object.assign(Object.create(null), S.load(storage,S.REVIEW_KEY) || {});
  let dueOnly = false, origin = "all";
  const focusKey = "ebs_recommendation_focus_v1";
  const focusValues = ["balanced","swap","expand"];
  let focus = S.load(storage,focusKey);
  if (!focusValues.includes(focus)) focus = "balanced";
  $("note-focus").value = focus;
  let activeIssue = "all", activeLang = "all";
  let notePage = 0, samplesOnly = false, editing = null;
  let hideOriginal = false, hideMeaning = false;
  const openGroups = new Set(["book:202612:ch1", "pdf:202606:ch1", "pdf:202606:ch2"]);
  const selected = {course:"all", issue:"all", lesson:"all", section:"all", search:""};
  const notesPerPage = 18;
  const grades = {hard:"어려움",again:"헷갈림",easy:"쉬움"};
  const reviewKey = (doc, detail) => [doc.key,detail.section,detail.original].join("|");
  const due = value => value && value.due <= S.seoulDay();

  function node(tag, options = {}, ...children) {
    const result = document.createElement(tag);
    for (const [key, value] of Object.entries(options)) {
      if (value === undefined || value === null) continue;
      if (key === "class") result.className = value;
      else if (key === "text") result.textContent = value;
      else if (key === "on") result.addEventListener("click", value);
      else result.setAttribute(key, value);
    }
    for (const child of children.flat()) {
      if (child !== null && child !== undefined) result.append(child);
    }
    return result;
  }
  const button = (label, action, extra = {}) =>
    node("button", {type:"button", class:"btn-ghost", text:label, on:action, ...extra});
  const tag = (label, kind = "") => node("span", {class:`badge ${kind}`, text:label});
  const text = (value, className = "secondary-copy") => node("p", {class:className, text:value});
  function persist(key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      $("library-status").textContent = "브라우저 저장 실패. 현재 학습 기록을 JSON으로 백업해 주세요.";
      return false;
    }
  }
  if (!S.load(storage, S.NOTE_KEY)) persist(S.NOTE_KEY, notes);
  const saveNotes = () => persist(S.NOTE_KEY, notes);
  function saveProgress() {
    const live = readProgress();
    for (const [key,value] of Object.entries(progress)) {
      const prior = progressBaseline[key] || {};
      const updates = Object.entries(value).filter(([field,entry]) =>
        JSON.stringify(entry) !== JSON.stringify(prior[field]));
      if (updates.length) live[key] = {...live[key],...Object.fromEntries(updates)};
    }
    if (!persist(S.PROGRESS_KEY,live)) return false;
    progress = live;
    progressBaseline = JSON.parse(JSON.stringify(live));
    return true;
  }
  function vaultNotes() {
    const vault = S.load(storage,VAULT_KEY);
    if (!vault || !Array.isArray(vault.overrides)) return [];
    const removed = new Set((Array.isArray(vault.removed) ? vault.removed : []).map(String));
    const local = new Set(notes.notes.map(note => String(note.id)));
    return vault.overrides.filter(note => note && typeof note.lesson === "string" &&
      !removed.has(String(note.id)) && !local.has(String(note.id))).map(note => ({...note,vault:true}));
  }
  window.addEventListener("storage",event => {
    if (event.key === S.PROGRESS_KEY) {
      progress = readProgress();
      progressBaseline = JSON.parse(JSON.stringify(progress));
      renderProgress();
    } else if (event.key !== VAULT_KEY) {
      return;
    }
    renderNotes();
  });
  function catalogue() {
    const docs = S.PAPER.concat(library.documents);
    const knownKeys = new Set(docs.map(doc => doc.key));
    for (const key of Object.keys(progress)) {
      if (knownKeys.has(key)) continue;
      const match = /^(ch1|ch2|pe|spk|lc|ew|jp1):[^:]+?(\d{6})_(\d+)\.pdf$/i.exec(key);
      if (match) docs.push({key,course:match[1].toLowerCase(),issue:match[2],episode:match[3],historic:true});
    }
    return docs;
  }
  function linkedNote(note) {
    return catalogue().find(doc => doc.key === note.docKey)
      || catalogue().find(doc => (doc.paper || doc.issue.startsWith("2026")) && S.lessonLabel(doc) === note.lesson);
  }
  function showTab(tab) {
    for (const toggle of document.querySelectorAll(".tab-btn")) {
      toggle.classList.toggle("active", toggle.dataset.tab === tab);
      toggle.setAttribute("aria-current", toggle.dataset.tab === tab ? "page" : "false");
    }
    for (const panel of document.querySelectorAll(".panel")) {
      panel.classList.toggle("active", panel.id === "tab-" + tab);
    }
    if (tab === "notes" && connectedSource()) refreshCoach();
  }
  document.querySelectorAll(".tab-btn").forEach(control =>
    control.addEventListener("click", () => showTab(control.dataset.tab)));

  function summarize(docs) {
    return [docs, ...["zh","en","jp"].map(lang =>
      docs.filter(doc => groups.get(doc.course).lang === lang))].map((items, index) => {
      const done = items.filter(doc => S.complete(progress[doc.key])).length;
      const percent = items.length ? Math.round(done * 100 / items.length) : 0;
      return node("div", {class:"card " + ["stat-card-all","stat-card-zh","stat-card-en","stat-card-jp"][index]},
        node("div", {class:"stat-label", text:["전체 진도","중국어","영어","일본어"][index]}),
        node("div", {class:"stat-value", text:`${percent}% `},
          node("span", {class:"stat-sub", text:`(${done}/${items.length})`})),
        node("div", {class:"progress-bar"},
          node("div", {class:`progress-fill fill-${["all","zh","en","jp"][index]}`, style:`width:${percent}%`})));
    });
  }
  function changeProgress(doc) {
    const previous = progress[doc.key] || {};
    const status = S.complete(previous) ? "missed" : S.missed(previous) ? "open" : "complete";
    progress[doc.key] = {...previous,status};
    saveProgress();
    renderProgress();
    [...$("course-list").querySelectorAll(".lesson-pill-main")]
      .find(control => control.dataset.lessonKey === doc.key)?.focus();
  }
  function jump(doc) {
    selected.course = doc.course;
    selected.issue = doc.issue;
    selected.lesson = doc.key;
    selected.section = "all";
    selected.search = "";
    samplesOnly = false;
    dueOnly = false;
    origin = "all";
    $("note-origin").value = origin;
    notePage = 0;
    $("note-search").value = "";
    showTab("notes");
    renderNotes();
    $("note-lesson-filter").focus();
  }
  function renderProgress() {
    const all = catalogue();
    const issues = [...new Set(all.map(doc => (doc.paper ? "book:" : "pdf:") + doc.issue))].sort().reverse();
    if (activeIssue !== "all" && !issues.includes(activeIssue)) activeIssue = "all";
    const scoped = all.filter(doc => activeIssue === "all" ||
      activeIssue === `${doc.paper ? "book" : "pdf"}:${doc.issue}`);
    $("summary-grid").replaceChildren(...summarize(scoped));
    $("issue-filters").replaceChildren(...["all", ...issues].map(issue => {
      const [type, month] = issue.split(":");
      return button(issue === "all" ? "전체 월호" : `${S.monthName(month)} · ${type === "book" ? "종이 교재" : "PDF"}`,
        () => { activeIssue = issue; renderProgress(); }, {class:`pill${activeIssue === issue ? " active" : ""}`});
    }));
    for (const control of $("lang-filters").querySelectorAll("button")) {
      control.classList.toggle("active", control.dataset.lang === activeLang);
      if (control.dataset.lang === "missed") control.textContent =
        `못함·보류 (${scoped.filter(doc => S.missed(progress[doc.key])).length})`;
    }
    const buckets = new Map();
    for (const course of S.COURSES) {
      for (const doc of scoped.filter(doc => doc.course === course.id)) {
        if (!["all","missed",course.lang].includes(activeLang)) continue;
        const key = `${doc.paper ? "book" : "pdf"}:${doc.issue}:${doc.course}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(doc);
      }
    }
    const cards = [];
    for (const [key, docs] of buckets.entries()) {
      const first = docs[0], course = groups.get(first.course);
      const visible = activeLang === "missed" ? docs.filter(doc => S.missed(progress[doc.key])) : docs;
      if (!visible.length) continue;
      const done = docs.filter(doc => S.complete(progress[doc.key])).length;
      const expanded = openGroups.has(key) || activeLang === "missed";
      const heading = button(`${course.name} · ${S.monthName(first.issue)} ${first.paper ? "종이 교재" : "PDF"}`,
        () => { if (openGroups.has(key)) openGroups.delete(key); else openGroups.add(key); renderProgress(); },
        {class:"course-title", "aria-expanded":String(expanded)});
      const header = node("div", {class:"course-header"},
        node("div", {class:"course-title-wrap"}, tag(course.lang === "zh" ? "중국어" : course.lang === "en" ? "영어" : "일본어", course.lang), heading),
        node("span", {class:"course-meta", text:`${done} / ${docs.length}`}));
      const pills = visible.map(doc => {
        const value = progress[doc.key] || {};
        const finished = S.complete(value);
        const status = finished ? "완료" : S.missed(value) ? "보류" : "미완료";
        const chip = button((finished ? "✓ " : S.missed(value) ? "⏸ " : "") + doc.episode,
          () => changeProgress(doc), {class:"lesson-pill-main", "data-lesson-key":doc.key,
            "aria-label":`${course.name} ${doc.episode}회차 ${status}`,
            title:[doc.broadcastDate,doc.title,status].filter(Boolean).join(" · ")});
        const note = button("📝", () => jump(doc), {class:"lesson-pill-note", "aria-label":`${doc.episode}회차 노트`});
        return node("div", {class:`lesson-pill ${finished ? "done " + course.lang : S.missed(value) ? "missed" : ""}`}, chip, note);
      });
      cards.push(node("article", {class:`course-card ${expanded ? "open" : ""}`}, header,
        node("div", {class:"course-body"}, node("div", {class:"lesson-pill-grid lesson-pills"}, ...pills))));
    }
    $("course-list").replaceChildren(...cards);
  }
  $("lang-filters").addEventListener("click", event => {
    if (!event.target.dataset.lang) return;
    activeLang = event.target.dataset.lang;
    renderProgress();
  });

  function setOptions(id, choices, value) {
    const select = $(id);
    select.replaceChildren(...choices.map(([key,label]) => node("option", {value:key, text:label})));
    select.value = choices.some(([key]) => key === value) ? value : choices[0]?.[0] || "";
    return select.value;
  }
  const filterOptions = (id, choices, value, defaultLabel) =>
    setOptions(id, [["all", defaultLabel], ...choices], value);
  const sectionsFor = doc => [
    ...new Set(["메인 주제",...(doc?.sections || []).map(section => section.label),"나만의 팁",
      ...(notes.notes.filter(note => linkedNote(note)?.key === doc?.key).map(note => note.section).filter(Boolean))])
  ];
  function syncForm() {
    const id = $("note-lesson").value;
    const choices = catalogue().map(doc => [doc.key, `${S.lessonLabel(doc)} · ${doc.issue.slice(0,4)}${doc.paper ? " · 종이 교재" : ""}`]);
    const additional = notes.notes.filter(note => note.lesson && !linkedNote(note)).map(note => note.lesson);
    choices.push(...[...new Set(additional)].map(value => ["legacy:" + value, value]));
    const selectedKey = setOptions("note-lesson", choices, selected.lesson !== "all" && editing === null ? selected.lesson : id);
    const doc = catalogue().find(item => item.key === selectedKey);
    const categories = sectionsFor(doc);
    $("note-section").value && categories.push($("note-section").value);
    setOptions("note-section", [...new Set(categories)].map(value => [value,value]), $("note-section").value);
  }
  function sourceURL(doc, page) {
    const suffix = page ? `#page=${page}` : "";
    if (!doc?.path) return "";
    if (localServer) return "/api/pdf/" + encodeURIComponent(doc.key) + suffix;
    if (localPreview) return preview.relativeRoot + doc.path.split("/").map(encodeURIComponent).join("/") + suffix;
    return "";
  }
  function sourceLink(doc, page, label) {
    const url = sourceURL(doc, page);
    if (url) return node("a", {class:"link-btn", href:url, target:"_blank", rel:"noopener noreferrer", text:label});
    if (validToken(bridgeToken) && doc?.path) {
      return button(label,async () => {
        const tab = window.open("about:blank","_blank");
        if (!tab) {
          $("library-status").textContent = "PDF를 열 수 있도록 팝업을 허용해 주세요.";
          return;
        }
        tab.opener = null;
        try {
          const response = await api("/api/pdf/" + encodeURIComponent(doc.key));
          if (!response.ok) throw Error();
          const local = URL.createObjectURL(await response.blob());
          tab.location.replace(local + (page ? `#page=${page}` : ""));
          setTimeout(() => URL.revokeObjectURL(local), 300000);
        } catch {
          tab.close();
          $("library-status").textContent = "Mac에서 PDF를 열지 못했습니다. 연결 상태를 확인해 주세요.";
        }
      },{class:"link-btn"});
    }
    return node("span", {class:"course-meta", text:`${label} · Mac 연결 필요`});
  }
  function reveal(value, kind, hidden) {
    return button(value, event => {
      const control = event.currentTarget;
      const visible = !control.classList.contains("revealed");
      control.classList.toggle("revealed", visible);
      control.setAttribute("aria-pressed", String(visible));
      if (visible) control.removeAttribute("aria-label");
      else control.setAttribute("aria-label", kind === "note-zh" ? "가려진 원문 보이기" : "가려진 뜻 보이기");
    }, {class:`reveal ${kind}${hidden ? " blur-hide" : ""}`,
      "aria-label":hidden ? (kind === "note-zh" ? "가려진 원문 보이기" : "가려진 뜻 보이기") : null,
      "aria-pressed":String(!hidden)});
  }
  function say(value, locale) {
    if (!("speechSynthesis" in window) || !value) return;
    const synth = speechSynthesis;
    const voice = synth.getVoices().find(item => item.localService && item.lang.startsWith(locale.slice(0,2)));
    if (!voice) {
      $("library-status").textContent = "이 언어의 기기 내 음성이 필요합니다. 사전 링크에서 발음을 확인할 수 있습니다.";
      return;
    }
    const utterance = new SpeechSynthesisUtterance(value);
    utterance.voice = voice;
    utterance.lang = locale;
    utterance.rate = .9;
    synth.cancel();
    synth.speak(utterance);
  }
  function tools(value, course) {
    if (!value) return [];
    const item = groups.get(course) || groups.get("ch1");
    const short = value.trim().slice(0,60);
    const query = encodeURIComponent(short);
    const dict = {
      zh:"https://zh.dict.naver.com/#/search?range=example&query=",
      en:"https://en.dict.naver.com/#/search?query=",
      jp:"https://ja.dict.naver.com/#/search?query="
    };
    const yg = {zh:"chinese/cn", en:"english", jp:"japanese"};
    const link = (label, href) => node("a", {class:"link-btn", href, text:label,
      target:"_blank", rel:"noopener noreferrer"});
    return [
      button("발음", () => say(value, item.locale), {class:"link-btn"}),
      link("YouGlish", `https://youglish.com/pronounce/${query}/${yg[item.lang]}`),
      link("사전", dict[item.lang] + query),
      (item.lang !== "en" && /[一-龯]/.test(value))
        ? link("한자 어원", "https://hanja.dict.naver.com/#/search?query=" + query) : null
    ];
  }
  function pdfChecks(doc, label, page) {
    if (!doc || !page) return null;
    const aliases = {ch1:{"단어 익히기":"vocab","오늘의 대화":"dialogue","어법 포인트":"grammar","표현 한 걸음 더":"practice"},
      ch2:{"生词":"vocab","课文":"dialogue","课文解说 / 본문 해설":"grammar","怎么说? 这么说! / 이렇게 말해요":"practice"}};
    const sectionKey = aliases[doc.course]?.[label] || label;
    const check = node("input", {type:"checkbox"});
    check.checked = Boolean(progress[doc.key]?.pdfSections?.[sectionKey]);
    check.addEventListener("change", () => {
      const previous = progress[doc.key] || {};
      progress[doc.key] = {...previous, pdfSections:{...previous.pdfSections,[sectionKey]:check.checked}};
      saveProgress();
    });
    return node("label",{class:"course-meta"},check," 항목 복습 완료");
  }
  function sectionLinks(doc, sections) {
    return sections.map(section => node("div", {class:"source-links"},
      node("span", {class:"course-meta", text:section.label}), ...section.pages.map(page =>
        sourceLink(doc,page,`PDF ${page}쪽`)), pdfChecks(doc,section.label,section.pages[0])));
  }
  async function refreshCoach() {
    if (checkingCoach) return;
    checkingCoach = true;
    try {
      const response = await api("/api/coach/status",{cache:"no-store"});
      coachAvailable = response.ok && (await response.json()).available === true;
    } catch {
      coachAvailable = false;
    } finally {
      checkingCoach = false;
    }
    for (const element of $("note-list").querySelectorAll(".coach-action")) element.hidden = !coachAvailable;
    for (const element of $("note-list").querySelectorAll(".coach-only")) element.hidden = !coachAvailable;
  }
  async function correctWithCoach(language, response, button, feedback) {
    const sentence = response.value.trim();
    if (!sentence || Array.from(sentence).length > 280) {
      feedback.textContent = "교정할 문장을 1~280자로 입력해 주세요.";
      return;
    }
    try {
      button.disabled = true;
      feedback.textContent = "기기 내에서 교정 중";
      const reply = await api("/api/coach",{method:"POST",cache:"no-store",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({language,sentence})});
      const result = await reply.json();
      if (!reply.ok || result.state !== "ok") {
        feedback.textContent = result.state === "failed" ? "기기 내 모델이 이 문장을 교정하지 못했습니다."
          : "현재 기기 내 교정을 사용할 수 없습니다.";
        return;
      }
      feedback.replaceChildren(node("strong",{text:"AI 교정 제안 · 기기 내 처리"}),
        text(result.sentence),text(result.explanation));
    } catch {
      feedback.textContent = "기기 내 교정 요청에 실패했습니다.";
    } finally {
      button.disabled = false;
    }
  }
  function practice(doc, detail, studyBlock, contextBlock) {
    const key = reviewKey(doc,detail);
    const previous = reviews[key];
    const practiceBox = node("details",{class:"practice-box"},
      node("summary",{text:"적용 · 말하기 · 복습"}));
    const locale = groups.get(doc.course).locale;
    const model = detail.sourceExample || detail.original;
    const cue = detail.prompt || detail.meaning;
    const question = cue ? node("div",{class:"recall-prompt"},
      text(detail.prompt ? "한국어를 보고 내 문장으로 말하기" : "뜻을 보고 원문을 떠올린 뒤 내 문장으로 말하기"),
      node("p",{text:cue})) : null;
    const follow = button("들으며 따라 말하기",() => say(model,locale),{class:"link-btn"});
    const recall = cue ? button("답 가리고 말하기",() => setRecall(!studyBlock.hidden),{class:"link-btn"}) : null;
    function setRecall(active) {
      studyBlock.hidden = active;
      if (contextBlock) contextBlock.hidden = active;
      follow.hidden = active;
      if (recall) {
        recall.textContent = active ? "교재 표현 확인" : "답 가리고 말하기";
        recall.setAttribute("aria-pressed",String(active));
      }
    }
    const practiceOptions = node("div",{class:"filter-group"},follow,recall);
    practiceBox.append(practiceOptions);
    if (question) practiceBox.append(question);
    if (detail.exercise) practiceBox.append(text(detail.exercise));
    if (dueOnly && cue) {
      practiceBox.open = true;
      setRecall(true);
    }
    if (detail.aiExample) {
      const answer = node("details",{},node("summary",{text:"AI 응용 예문 가리기·확인"}));
      answer.append(node("div",{class:"origin-block ai"},text("AI 생성 보충 · 교재 밖 응용"),
        reveal(detail.aiExample,"note-zh",hideOriginal),
        detail.aiMeaning ? reveal(detail.aiMeaning,"note-ko",hideMeaning) : null,
        ...(detail.drill || []).map(([context,value]) => text(context + " · " + value))));
      practiceBox.append(answer);
    }
    if (detail.check || connectedSource()) {
      const response = node("textarea",{class:"form-input","aria-label":"직접 만든 문장",
        maxlength:"280",placeholder:"말한 문장을 적거나 단어를 바꿔 보세요."});
      const feedback = node("div",{class:"secondary-copy",role:"status"});
      const local = detail.check ? button("구조 점검",() => {
        feedback.textContent = S.localFeedback(detail.check,response.value);
      },{class:"link-btn",title:"지원하는 문형을 기기 내 규칙으로 확인합니다."}) : null;
      const coach = connectedSource() ? button("기기 내 AI 교정",event =>
        correctWithCoach(groups.get(doc.course).lang,response,event.currentTarget,feedback),
        {class:"link-btn coach-action",hidden:coachAvailable ? null : "",
          title:"직접 만든 문장만 이 Mac의 모델로 보냅니다."}) : null;
      practiceBox.append(node("div",{class:detail.check ? "" : "coach-only",
        hidden:detail.check || coachAvailable ? null : ""},response,local,coach,feedback));
    }
    const toolbar = node("div",{class:"filter-group"},
      button(previous ? "복습 대상에서 빼기" : "복습 대상으로 선택",() => {
        if (previous) delete reviews[key];
        else reviews[key] = {due:S.seoulDay(),interval:0};
        persist(S.REVIEW_KEY,reviews);
        renderNotes();
        reopenPractice(key);
      },{class:"link-btn"}));
    if (previous) {
      for (const [grade,label] of Object.entries(grades)) {
        toolbar.append(button(label,() => {
          reviews[key] = S.scheduleReview(previous,grade);
          persist(S.REVIEW_KEY,reviews);
          renderNotes();
          reopenPractice(key);
        },{class:"link-btn"}));
      }
      const priorGrade = grades[previous.grade];
      toolbar.append(node("span",{class:"course-meta review-due",
        text:(priorGrade ? "최근 " + priorGrade + " · " : "") + "다음 복습 " + previous.due}));
    }
    practiceBox.append(toolbar);
    practiceBox.dataset.reviewKey = key;
    return practiceBox;
  }
  function reopenPractice(key) {
    const details = [...$("note-list").querySelectorAll(".practice-box")].find(box => box.dataset.reviewKey === key);
    if (details) details.open = true;
  }
  function transcriptCard(doc) {
    const transcript = library.transcripts?.[doc.key];
    if (!transcript?.segments?.length) return null;
    const box = node("details",{class:"source-details"},
      node("summary",{text:"로컬 방송 녹취"}),
      transcript.playbackRate ? text("기록된 배속 " + transcript.playbackRate + "×") : null);
    for (const segment of transcript.segments) {
      const seconds = n => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2,"0");
      const timing = segment.startSeconds == null ? "시간 미제공"
        : seconds(segment.startSeconds) + (segment.endSeconds == null ? "" : "–" + seconds(segment.endSeconds));
      box.append(node("div",{class:"origin-block"},node("strong",{text:segment.label}),
        text(timing + " · " + (segment.verifiedByUser ? "사용자 확인" : "음성인식·사용자 미확인")),text(segment.text)));
    }
    return box;
  }
  function renderLessonNote(doc) {
    const note = library.lessonNotes?.[doc.key];
    if (!note || note.sha256 !== doc.sha256) return null;
    const source = node("div", {class:"origin-block"}, text("교재 핵심 표현"));
    const {focus, points} = note.source;
    if (focus) source.append(text(focus.original), sourceLink(doc, focus.page, `PDF ${focus.page}쪽`));
    for (const point of points) {
      source.append(node("div", {class:"source-links"},
        reveal(point.original, "note-zh", hideOriginal),
        point.meaning ? reveal(point.meaning, "note-ko", hideMeaning) : null,
        point.pronunciation ? text("발음 · " + point.pronunciation) : null,
        sourceLink(doc, point.page, `${point.section} · PDF ${point.page}쪽`),
        point.meaningPage && point.meaningPage !== point.page
          ? sourceLink(doc,point.meaningPage,`뜻 · PDF ${point.meaningPage}쪽`) : null));
    }
    const companion = note.companion;
    return node("details", {class:"source-details", open:""},
      node("summary", {text:"회차별 학습 노트"}),
      focus || points.length ? source : null,
      companion ? node("div", {class:"origin-block ai"},
        text("AI 보충 설명 · 교재 밖 예문"),
        text(companion.explanation),
        reveal(companion.example, "note-zh", hideOriginal),
        reveal(companion.translation, "note-ko", hideMeaning)) : null,
      node("div", {class:"origin-block"}, text("말하기·복습"), text(note.practice),
        node("strong",{text:"내 문장 만들기"}),text(note.application),
        node("strong",{text:"교재와 대조"}),text(note.selfCheck)));
  }

  function renderPdfCard(item) {
    const {doc, detail} = item;
    const course = groups.get(doc.course);
    const metadata = [S.monthName(doc.issue), `${doc.episode}회차`, doc.broadcastDate].filter(Boolean).join(" · ");
    const title = detail?.section || (item.section === "메인 주제" ? doc.title || "표제 확인 필요" : item.section);
    const provenance = !detail ? "PDF 출처" : detail.referenceOnly ? "본문에서 검색됨" :
      detail.origin === "suggested" ? "AI 추가 추천 · 본문 확인" : "교재 지정 표현";
    const card = node("article", {class:"note-card", "data-pdf-key":doc.key},
      node("div",{class:"note-card-head"},tag(course.name,course.lang),
        tag(provenance,detail?.origin === "suggested" ? "suggested" : "pdf"),
        detail?.extraction === "text" ? tag("PDF 텍스트 추출") : null),
      text(metadata),node("h3",{text:title}));
    if (detail) {
      const studyBlock = node("div", {class:"origin-block"},
        text("교재 원문"),
        ...(detail.original ? [reveal(detail.original,"note-zh",hideOriginal)] : []),
        ...(detail.pronunciation ? [text("발음 · " + detail.pronunciation)] : []),
        ...(detail.meaning ? [text(detail.meaningOrigin ? "뜻 · 보충 해석" : "뜻"),reveal(detail.meaning,"note-ko",hideMeaning)] : []),
        ...(detail.sourceExample ? [text("교재 예문"),reveal(detail.sourceExample,"note-zh",hideOriginal)] : []),
        ...(detail.sourceExampleMeaning ? [reveal(detail.sourceExampleMeaning,"note-ko",hideMeaning)] : []),
        detail.sourceContext ? node("details",{class:"source-details"},node("summary",{text:"본문의 앞뒤 구절"}),
          reveal(detail.sourceContext,"note-zh",hideOriginal)) : null);
      const contextBlock = detail.structure || detail.context || detail.reason || detail.nuance
        ? node("div",{class:"origin-block ai"},text("학습 보충 · 원문 기반"),
          detail.structure ? text("문장 구조 · " + detail.structure) : null,
          detail.context ? text("사용 맥락 · " + detail.context) : null,
          detail.nuance ? text(detail.nuance) : null,
          detail.reason ? text("추천 이유 · " + detail.reason) : null)
        : null;
      card.append(studyBlock);
      if (contextBlock) card.append(contextBlock);
      card.append(node("div",{class:"source-links"},sourceLink(doc,detail.page,`PDF ${detail.page}쪽`),
        detail.meaningPage ? sourceLink(doc,detail.meaningPage,`뜻 · PDF ${detail.meaningPage}쪽`) : null,
        pdfChecks(doc,detail.section,detail.page)));
      if (detail.original && !detail.referenceOnly) card.append(practice(doc,detail,studyBlock,contextBlock));
    } else {
      if (item.section === "메인 주제" && doc.original) card.append(reveal(doc.original,"note-zh",hideOriginal));
      if (item.section === "메인 주제" && doc.pronunciation) card.append(text("발음 · " + doc.pronunciation));
      const sections = (doc.sections || []).filter(s => s.label !== "메인 주제");
      if (item.section === "메인 주제") {
        card.append(sourceLink(doc,1,"첫 페이지 · PDF 1쪽"));
        const lessonNote = renderLessonNote(doc);
        if (lessonNote) card.append(lessonNote);
        if (doc.course === "pe") {
          const listened = node("input",{type:"checkbox"});
          listened.checked = Boolean(progress[doc.key]?.broadcastListened);
          listened.addEventListener("change",() => {
            progress[doc.key] = {...progress[doc.key],broadcastListened:listened.checked};
            saveProgress();
          });
          card.append(node("label",{class:"course-meta"},listened," 방송 들음 · 선택"));
          const transcript = transcriptCard(doc);
          if (transcript) card.append(transcript);
        }
        if (sections.length) card.append(node("details",{class:"source-details"},node("summary",{text:"교재 항목과 원본 쪽"}),
          ...sectionLinks(doc,sections)));
      } else {
        card.append(...sectionLinks(doc,sections.filter(section => section.label === item.section)));
      }
    }
    card.append(text(doc.path.split("/").pop()));
    const actions = tools(detail?.original, doc.course);
    if (detail?.relatedTerm) actions.push(button(`연관 표현 · ${detail.relatedTerm}`, () => {
      selected.lesson = "all";
      selected.section = "all";
      samplesOnly = false;
      selected.search = detail.relatedTerm;
      $("note-search").value = detail.relatedTerm;
      notePage = 0;
      renderNotes();
    },{class:"link-btn"}));
    const related = library.documents.find(other => other.key === detail?.relatedLesson)
      || library.documents.find(other => other.key !== doc.key && other.course === doc.course &&
           other.issue === doc.issue && Number(other.episode) === Number(doc.episode) + 1);
    if (related) actions.push(button(`관련 회차 · ${related.episode}회차`, () => jump(related), {class:"link-btn"}));
    card.append(node("div",{class:"note-actions"},...actions));
    return card;
  }
  function renderUserCard(note, archive = false, readOnly = false) {
    const doc = linkedNote(note), course = doc && groups.get(doc.course);
    const original = note.original || note.zh;
    const pron = note.pronunciation || note.pinyin;
    const meaning = note.meaning || note.source;
    const example = [note.exampleZh,note.example].filter(Boolean).join("\n");
    return node("article",{class:"note-card"},
      node("div",{class:"note-card-head"}, tag(archive ? note.origin === "user" ? "보관한 내 노트" : "이전 기본 노트" : "내 노트","book"),
        tag(doc ? S.lessonLabel(doc) : note.lesson || "기타","pdf")),
      node("h3",{text:note.section || "이전 메모"}),
      archive ? text(note.archivedReason) : null,
      original ? reveal(original,"note-zh",hideOriginal) : null,
      pron ? text("발음 · " + pron) : null,
      meaning ? reveal(meaning,"note-ko",hideMeaning) : null,
      example ? node("div",{class:"origin-block"},text("응용 예문"),text(example)) : null,
      node("div",{class:"note-actions"}, ...tools(archive ? null : original,course?.id),
        archive ? button("내 노트로 복구",() => restoreNote(note))
          : readOnly ? null : button("수정",() => editNote(note),{class:"link-btn"}),
        !archive && !readOnly ? button("보관",() => archiveNote(note),{class:"link-btn",
          title:"현재 목록에서 빼고 보관함에 저장합니다."}) : null));
  }
  function noteMatches(note, word) {
    return Object.values(note).filter(value => typeof value === "string").some(value => S.normalize(value).toLowerCase().includes(word));
  }
  function renderNotes() {
    selected.course = filterOptions("note-course",S.COURSES.map(course => [course.id,course.name]),selected.course,"전체 강좌");
    const courseDocs = catalogue().filter(doc => selected.course === "all" || doc.course === selected.course);
    selected.issue = filterOptions("note-issue",[...new Set(courseDocs.map(doc => doc.issue))].sort().reverse()
      .map(issue => [issue,S.monthName(issue)]),selected.issue,"전체 월호");
    const issueDocs = courseDocs.filter(doc => selected.issue === "all" || doc.issue === selected.issue);
    selected.lesson = filterOptions("note-lesson-filter",issueDocs.map(doc =>
      [doc.key,`${S.lessonLabel(doc)}${doc.title ? " · " + doc.title : doc.paper ? " · 종이 교재" : ""}`]),
      selected.lesson,"전체 회차");
    const matching = issueDocs.filter(doc => selected.lesson === "all" || doc.key === selected.lesson);
    const relevantNotes = [...notes.notes,...vaultNotes()].filter(note => {
      const doc = linkedNote(note);
      if (doc) return matching.includes(doc);
      return selected.course === "all" && selected.issue === "all" && selected.lesson === "all";
    });
    const labels = [...new Set([...matching.flatMap(doc => (doc.sections || []).map(section => section.label)),
      ...relevantNotes.map(note => note.section).filter(Boolean),
      ...matching.some(doc => progress[doc.key]?.memo || progress[doc.key]?.memoZh || progress[doc.key]?.recoveredMemos?.length)
        ? ["이전 진도 메모"] : []])];
    selected.section = filterOptions("note-section-filter",labels.map(label => [label,label]),selected.section,"전체 교재 항목");
    const word = S.normalize(selected.search).trim().toLowerCase();
    const entries = [];
    const availableCards = samplesOnly ? library.samples :
      [...library.samples,...library.designated,...library.recommendations];
    const byLesson = new Map();
    for (const detail of availableCards) {
      if (!byLesson.has(detail.key)) byLesson.set(detail.key,[]);
      byLesson.get(detail.key).push(detail);
    }
    for (const doc of matching.filter(doc => !doc.paper && !doc.historic)) {
      const details = byLesson.get(doc.key) || [];
      if (origin === "suggested" && focus !== "balanced") {
        details.sort((a,b) => Number(b.focus === focus) - Number(a.focus === focus));
      }
      if (samplesOnly && !details.length) continue;
      const include = section => selected.section === "all" || selected.section === section;
      const matchingHit = doc.hits?.find(hit => S.normalize(hit.term).toLowerCase() === word);
      const metadataMatch = noteMatches({...doc, courseName:groups.get(doc.course).name,
        monthName:S.monthName(doc.issue), ...library.lessonNotes?.[doc.key]?.companion, labels:doc.sections.map(section => section.label).join(" ")},word);
      if (!dueOnly && origin === "all" && include("메인 주제") && (!word || metadataMatch || matchingHit)) {
        entries.push({doc, section:"메인 주제"});
      }
      for (const detail of details) {
        const correctOrigin = origin === "all" || origin === (detail.origin === "suggested" ? "suggested" : "printed");
        if (include(detail.section) && correctOrigin && (!dueOnly || due(reviews[reviewKey(doc,detail)]))
            && (!word || noteMatches(detail,word))) entries.push({doc,detail});
      }
      if (!dueOnly && origin === "all" && selected.section !== "all" && selected.section !== "메인 주제" &&
          (doc.sections || []).some(section => section.label === selected.section) &&
          !details.some(detail => detail.section === selected.section) && (!word || matchingHit || metadataMatch)) {
        entries.push({doc,section:selected.section});
      }
      if (!dueOnly && matchingHit && selected.section === "all" && origin === "all" &&
          !details.some(detail => noteMatches(detail,word))) {
        entries.push({doc,detail:{section:"연관 표현",page:matchingHit.pages[0],original:matchingHit.term,
          origin:"suggested",referenceOnly:true}});
      }
    }
    const custom = relevantNotes.filter(note =>
      (selected.section === "all" || selected.section === note.section) && (!word || noteMatches(note,word)));
    const progressMemos = matching.flatMap(doc => {
      const value = progress[doc.key];
      if (!value || (!value.memo && !value.memoZh && !value.recoveredMemos?.length)) return [];
      const note = {docKey:doc.key,section:"이전 진도 메모",source:value.memo,zh:value.memoZh,
        example:(Array.isArray(value.recoveredMemos) ? value.recoveredMemos : []).join("\n")};
      return (!word || noteMatches(note,word)) && ["all","이전 진도 메모"].includes(selected.section) ? [note] : [];
    });
    const items = dueOnly || origin !== "all" ? entries :
      [...custom.map(note => ({note,readOnly:note.vault === true})),...progressMemos.map(note => ({note,readOnly:true})),...entries];
    const available = new Map(library.documents.map(doc => [doc.key,doc]));
    const dueCount = [...library.samples,...library.designated,...library.recommendations].filter(detail =>
      available.has(detail.key) && due(reviews[reviewKey(available.get(detail.key),detail)])).length;
    $("due-toggle").textContent = "오늘 복습 " + dueCount;
    $("due-toggle").setAttribute("aria-pressed",String(dueOnly));
    $("due-toggle").classList.toggle("active",dueOnly);
    const pageCount = Math.max(1,Math.ceil(items.length / notesPerPage));
    notePage = Math.min(notePage,pageCount - 1);
    $("note-list").replaceChildren(...(items.length ? items.slice(notePage * notesPerPage,(notePage + 1) * notesPerPage)
      .map(item => item.note ? renderUserCard(item.note,false,item.readOnly) : renderPdfCard(item)) :
      [node("div",{class:"card",text:"조건에 맞는 학습 노트가 없습니다."})]));
    const pagination = $("note-pagination");
    pagination.hidden = pageCount === 1;
    pagination.replaceChildren(button("이전",() => {notePage--;renderNotes();},{disabled:notePage === 0 ? "" : null}),
      text(`${notePage + 1} / ${pageCount}`),
      button("다음",() => {notePage++;renderNotes();},{disabled:notePage + 1 === pageCount ? "" : null}));
    $("focus-filter").hidden = origin !== "suggested";
    $("sample-toggle").disabled = library.samples.length === 0;
    $("sample-toggle").classList.toggle("active",samplesOnly);
    $("sample-toggle").setAttribute("aria-pressed",String(samplesOnly));
    $("archive-panel").hidden = !notes.archive.length;
    $("archive-title").textContent = `노트 보관함 (${notes.archive.length})`;
    if ($("archive-panel").open) $("archive-list").replaceChildren(...notes.archive.map(note => renderUserCard(note,true)));
    syncForm();
  }
  $("archive-panel").addEventListener("toggle",() => { if ($("archive-panel").open) renderNotes(); });
  for (const [id,field] of [["note-course","course"],["note-issue","issue"],["note-lesson-filter","lesson"],["note-section-filter","section"]]) {
    $(id).addEventListener("change",event => {
      selected[field] = event.target.value;
      if (field === "course" || field === "issue") selected.lesson = "all";
      if (field !== "section") selected.section = "all";
      if (samplesOnly && ["issue","lesson"].includes(field) && event.target.value !== "all") {
        const verified = library.documents.some(doc =>
          (field === "issue" ? doc.issue : doc.key) === event.target.value &&
          (selected.course === "all" || selected.course === doc.course) &&
          library.samples.some(detail => detail.key === doc.key));
        if (!verified) samplesOnly = false;
      }
      notePage = 0;
      renderNotes();
    });
  }
  $("note-search").addEventListener("input",event => {selected.search=event.target.value;notePage=0;renderNotes();});
  $("sample-toggle").addEventListener("click",() => {samplesOnly=!samplesOnly;dueOnly=false;notePage=0;renderNotes();});
  $("note-origin").addEventListener("change",event => {origin=event.target.value;notePage=0;renderNotes();});
  $("note-focus").addEventListener("change",event => {
    focus = focusValues.includes(event.target.value) ? event.target.value : "balanced";
    persist(focusKey,focus);notePage=0;renderNotes();
  });
  $("due-toggle").addEventListener("click",() => {
    dueOnly=!dueOnly; samplesOnly=false; notePage=0;
    if (dueOnly) {
      Object.assign(selected,{course:"all",issue:"all",lesson:"all",section:"all",search:""});
      $("note-search").value="";
      $("note-origin").value=origin="all";
    }
    renderNotes();
  });
  for (const [id,kind] of [["btn-hide-zh","original"],["btn-hide-ko","meaning"]]) {
    $(id).addEventListener("click",event => {
      if (kind === "original") hideOriginal = !hideOriginal; else hideMeaning = !hideMeaning;
      const hidden = kind === "original" ? hideOriginal : hideMeaning;
      event.target.setAttribute("aria-pressed", String(hidden));
      event.target.textContent = (kind === "original" ? "원문" : "뜻") + (hidden ? " 보이기" : " 가리기");
      renderNotes();
    });
  }
  $("note-lesson").addEventListener("change",() => {
    const doc = catalogue().find(item => item.key === $("note-lesson").value);
    setOptions("note-section",sectionsFor(doc).map(value => [value,value]),"메인 주제");
  });
  function resetNote() {
    editing = null;
    for (const id of ["note-original","note-pronunciation","note-meaning","note-example"]) $(id).value = "";
    $("cancel-note").hidden = true;
  }
  function editNote(note) {
    editing = note;
    const doc = linkedNote(note);
    $("note-lesson").value = doc?.key || "legacy:" + note.lesson;
    setOptions("note-section",[...new Set([...sectionsFor(doc),note.section || "나만의 팁"])].map(value => [value,value]),note.section);
    $("note-original").value = note.original ?? note.zh ?? "";
    $("note-pronunciation").value = note.pronunciation ?? note.pinyin ?? "";
    $("note-meaning").value = note.meaning ?? note.source ?? "";
    $("note-example").value = [note.exampleZh,note.example].filter(Boolean).join("\n");
    $("note-form").open = true;
    $("note-original").focus();
    $("cancel-note").hidden = false;
  }
  function archiveNote(note) {
    notes.notes = notes.notes.filter(item => item !== note);
    notes.archive.unshift({...note,archivedReason:"직접 보관한 내 노트",origin:"user"});
    if (editing === note) resetNote();
    saveNotes();
    renderNotes();
  }
  function restoreNote(note) {
    const {archivedReason, ...restored} = note;
    const id = note.origin === "user" ? note.id : Date.now();
    notes.notes.unshift({...restored,origin:"user",id});
    notes.archive = notes.archive.filter(item => item !== note);
    saveNotes();
    renderNotes();
  }
  $("cancel-note").addEventListener("click",resetNote);
  $("save-note").addEventListener("click",() => {
    const key = $("note-lesson").value;
    const doc = catalogue().find(item => item.key === key);
    const original = $("note-original").value.trim(), meaning = $("note-meaning").value.trim();
    if (!original && !meaning) { $("note-save-status").textContent = "원문 또는 뜻을 입력해 주세요."; return; }
    const value = {...editing, id:editing?.id || Date.now(), origin:"user", docKey:doc?.key,
      lesson:doc ? S.lessonLabel(doc) : key.replace(/^legacy:/,"") || "기타",
      section:$("note-section").value, original, meaning, pronunciation:$("note-pronunciation").value.trim(),
      example:$("note-example").value.trim(), exampleZh:""};
    notes.notes = editing ? notes.notes.map(note => note === editing ? value : note) : [value,...notes.notes];
    $("note-save-status").textContent = saveNotes() ? "저장했습니다." : "저장에 실패했습니다.";
    resetNote();
    renderNotes();
  });

  function applyLibrary(incoming) {
    if (!S.record(incoming) || !Array.isArray(incoming.documents) || !Array.isArray(incoming.samples)) throw Error("PDF 목록 형식 오류");
    const safe = incoming.documents.filter(doc => S.record(doc) && groups.has(doc.course) &&
      /^\d{6}$/.test(doc.issue) && /^\d+$/.test(doc.episode) && typeof doc.key === "string" &&
      typeof doc.path === "string" && !doc.path.split("/").some(part => part === ".." || !part) &&
      !doc.path.includes("\\") && /\.pdf$/i.test(doc.path) && Number.isInteger(doc.pageCount) &&
      Array.isArray(doc.sections) && doc.sections.every(section => typeof section.label === "string" &&
        Array.isArray(section.pages) && section.pages.every(page => Number.isInteger(page) && page > 0)));
    const safeKeys = new Set(safe.map(doc => doc.key));
    const checkDetails = list => Array.isArray(list) ? list.filter(card => S.record(card) &&
      safeKeys.has(card.key) && typeof card.original === "string" && typeof card.section === "string" &&
      Number.isInteger(card.page) && card.page >= 1) : [];
    library = {...incoming,documents:safe,samples:checkDetails(incoming.samples),
      designated:checkDetails(incoming.designated),recommendations:checkDetails(incoming.recommendations),stats:{files:safe.length,
      pages:safe.reduce((sum,doc) => sum + doc.pageCount,0)}};
    const issues = new Set(safe.map(doc => doc.issue)).size;
    const noteCount = safe.filter(doc => library.lessonNotes?.[doc.key]).length;
    const pending = safe.filter(doc => !doc.title || !doc.broadcastDate || doc.error || doc.textlessPages?.length).length;
    $("library-status").textContent = `로컬 PDF ${safe.length}개 · ${library.stats.pages}쪽 · ${issues}개 월호 · 회차 노트 ${noteCount}개` +
      (library.scannedAt ? ` · 스캔 ${calendarDates.format(new Date(library.scannedAt))}` : "") +
      (library.missingNotes?.length ? ` · 노트 확인 필요 ${library.missingNotes.length}개` : "") +
      (pending ? ` · 확인 필요 ${pending}건` : "") +
      (library.unclassified?.length ? ` · 분류 미확인 ${library.unclassified.length}개` : "") +
      (library.duplicates?.length ? ` · 중복 ${library.duplicates.length}개` : "");
    renderProgress();
    renderNotes();
  }
  let lastScan = 0, scanning = false;
  async function refreshPDF(rescan = false) {
    if (scanning) return;
    scanning = true;
    lastScan = Date.now();
    const status = $("library-status");
    try {
      status.textContent = rescan ? "PDF 변경 사항 확인 중" : "로컬 PDF 목록 확인 중";
      const response = await api(rescan ? "/api/library/rescan" : "/api/library",
         {method:rescan ? "POST" : "GET",cache:"no-store"});
      if (!response.ok) throw Error();
      const updated = await response.json();
      if (updated.scannedAt !== library.scannedAt || !library.documents.length) applyLibrary(updated);
      else status.textContent = `Mac 연결됨 · PDF ${library.stats.files}개 · 회차 노트 ${Object.keys(library.lessonNotes || {}).length}개`;
    } catch {
      status.textContent = "Mac 연결 실패 · Mac 연동 프로그램과 브라우저의 기기 연결 권한을 확인해 주세요.";
    } finally {
      scanning = false;
    }
  }
  $("rescan").addEventListener("click",() => refreshPDF(true));

  const legacySlotKey = "ebs_slot_status_v2";
  const oldSlotState = S.load(storage,legacySlotKey) || {};
  let weeks = S.load(storage,WEEK_KEY) || {};
  const thisWeek = S.weekStart();
  $("btn-export").addEventListener("click",() => {
    const blob = new Blob([JSON.stringify({progress,notes:notes.notes,archive:notes.archive,weeks,reviews},null,2)],
      {type:"application/json"});
    const url = URL.createObjectURL(blob);
    node("a",{href:url,download:`ebs-study-backup-${new Date().toISOString().slice(0,10)}.json`}).click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  });
  $("btn-import").addEventListener("click",() => $("file-import").click());
  $("file-import").addEventListener("change",async event => {
    if (!event.target.files[0]) return;
    try {
      const incoming = JSON.parse(await event.target.files[0].text());
      const merged = S.mergeProgress(progress,incoming.progress || incoming);
      const extra = S.collectNotes(Array.isArray(incoming.notes) ? incoming.notes : [],known);
      const distinct = list => [...new Map(list.filter(S.record).map(note => [S.fingerprint(note),note])).values()];
      notes = {notes:distinct([...extra.notes,...notes.notes]),
        archive:distinct([...extra.archive,...(Array.isArray(incoming.archive) ? incoming.archive : []),...notes.archive])};
      progress = merged;
      if (S.record(incoming.weeks)) {
        for (const [week,value] of Object.entries(incoming.weeks)) {
          if (/^\d{4}-\d\d-\d\d$/.test(week) && S.record(value)) weeks[week] = {...value,...weeks[week]};
        }
        persist(WEEK_KEY,weeks);
      }
      if (S.record(incoming.reviews)) {
        for (const [key,value] of Object.entries(incoming.reviews)) {
          if (S.record(value) && /^\d{4}-\d\d-\d\d$/.test(value.due) &&
              (!reviews[key] || (value.lastRated || "") > (reviews[key].lastRated || ""))) reviews[key] = value;
        }
        persist(S.REVIEW_KEY,reviews);
      }
      const saved = saveProgress() && saveNotes();
      if (saved) $("library-status").textContent = "학습 기록을 현재 기록에 합쳤습니다.";
      renderProgress();
      renderNotes();
      renderSchedule();
    } catch { $("library-status").textContent = "학습 기록을 불러오지 못했습니다."; }
    event.target.value = "";
  });
  function theme(dark) {
    document.body.classList.toggle("dark",dark);
    $("btn-theme").textContent = dark ? "라이트 모드" : "다크 모드";
  }
  $("today-date-badge").textContent = new Intl.DateTimeFormat("ko-KR",{
    timeZone:"Asia/Seoul",dateStyle:"medium"
  }).format(new Date());
  $("btn-refresh").addEventListener("click",() => location.reload());
  theme(storage.getItem("ebs_theme_v1") === "dark");
  $("btn-theme").addEventListener("click",() => {
    const dark = !document.body.classList.contains("dark");
    theme(dark);
    storage.setItem("ebs_theme_v1",dark ? "dark" : "light");
  });

  // Original routine positions are retained for importing its prior status keys.
  const routine = [
    [1,"월요일",[[0,"07:20","08:00","zh","초급 중국어 · Power English"],[2,"16:40","17:40","zh","초급 중국어"],[3,"","","jp","입이 트이는 영어 · 초급 일본어"]]],
    [2,"화요일",[[0,"07:20","08:00","zh","초급 중국어 · Power English"],[2,"16:40","17:40","en","영어·일본어 복습"]]],
    [3,"수요일",[[0,"07:20","08:00","zh","초급 중국어 · Power English"],[1,"16:20","17:40","jp","초급 일본어 · 중국어"],[2,"19:00","20:00","en","귀가 트이는 영어 · 입이 트이는 영어"]]],
    [4,"목요일",[[0,"07:20","08:00","zh","중급 중국어 · Power English"],[1,"16:40","17:40","zh","중급 중국어"],[2,"","","en","Easy Writing · 입이 트이는 영어"]]],
    [5,"금요일",[[0,"07:20","08:00","zh","중급 중국어 · Power English"],[1,"16:40","17:40","zh","중급 중국어"],[2,"","","en","귀가 트이는 영어 · 입이 트이는 영어"]]],
    [6,"토요일",[[0,"","","zh","중급 중국어"],[2,"15:40","17:40","en","Power English · 중국어 복습"]]],
    [0,"일요일",[[0,"","","zh","중국어 교재 복습"],[2,"","","en","영어 · 일본어 누적 복습"]]],
  ];
  if (!S.own(weeks,thisWeek)) {
    const migrated = {};
    if (!S.own(weeks,"_migrated")) {
      const cachedEvents = S.load(storage,"ebs_gcal_synced_events_v1");
      const syncedDays = new Set(Array.isArray(cachedEvents) ? cachedEvents.map(event => Number(event.dayIndex)) : []);
      for (const [day,,slots] of routine) {
        for (const [position,[originalIndex]] of slots.entries()) {
          const legacy = oldSlotState[`${day}:${syncedDays.has(day) ? position : originalIndex}`];
          if (["todo","done","missed"].includes(legacy)) migrated[`${day}:${originalIndex}`] = legacy;
        }
      }
    }
    weeks[thisWeek] = migrated;
    weeks._migrated = true;
    persist(WEEK_KEY,weeks);
  }
  const calendarDates = new Intl.DateTimeFormat("ko-KR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"});
  const clock = minute => `${String(Math.floor(minute / 60)).padStart(2,"0")}:${String(minute % 60).padStart(2,"0")}`;
  let calendar = {state:"disconnected", busy:[]};
  let overrides = S.load(storage,"ebs_routine_overrides_v1") || {};
  let syncInFlight = false;
  function busyFor(day) {
    if (calendar.week !== thisWeek) return [];
    const base = Date.parse(thisWeek + "T00:00:00+09:00") + ((day + 6) % 7) * 86400000;
    return calendar.busy.map(block => ({start:Math.max(0,(Date.parse(block.start) - base)/60000),
      end:Math.min(1440,(Date.parse(block.end) - base)/60000)})).filter(block => block.start < block.end);
  }
  function renderSchedule() {
    const data = weeks[thisWeek];
    const done = routine.flatMap(([day,,slots]) => slots.map(([index]) => data[`${day}:${index}`]))
      .filter(value => value === "done").length;
    const total = routine.reduce((sum,[,,slots]) => sum + slots.length,0);
    $("weekly-review-card").replaceChildren(node("strong",{text:`이번 주 학습 슬롯 ${done} / ${total} 완료`}));
    $("schedule-grid").replaceChildren(...routine.map(([day,title,slots]) => {
      const busy = busyFor(day);
      const readings = slots.map(([index,from,to,lang,name]) => {
        const id = `${day}:${index}`, overrideKey = `${thisWeek}:${id}`;
        const start = from ? overrides[overrideKey] ?? S.clockMinutes(from) : null;
        const end = start === null ? null : start + S.clockMinutes(to) - S.clockMinutes(from);
        return {id,overrideKey,start,end,lang,name};
      });
      return node("article",{class:"day-card"}, node("div",{class:"day-head"},node("strong",{text:title})),
        ...readings.map(slot => {
          const {id,overrideKey,start,end,lang,name} = slot;
          const current = data[id] || "todo";
          const label = {todo:"예정",done:"완료",missed:"못함"}[current] || "예정";
          const conflict = start !== null && S.overlaps(start,end,busy);
          const blocked = readings.filter(other => other !== slot && other.start !== null);
          const suggestion = conflict && calendar.state === "ok" && current !== "done"
            ? S.alternateSlot(start,end,busy,blocked) : null;
          return node("div",{class:`slot ${lang} ${current === "done" ? "done-slot" : current === "missed" ? "missed-slot" : ""}`},
            node("div",{class:"slot-time",text:start === null ? "자유 복습" : `${clock(start)}~${clock(end)}`}),
            node("div",{},node("strong",{text:name}),text(label),
              button("상태 바꾸기",() => {
                data[id] = current === "todo" ? "done" : current === "done" ? "missed" : "todo";
                persist(WEEK_KEY,weeks); renderSchedule();
              },{class:"link-btn","aria-label":`${name} ${label}, 상태 바꾸기`}),
              conflict ? text(calendar.state === "error" ? "이전 일정 기준 충돌" : "개인 일정과 충돌","routine-conflict") : null,
              suggestion !== null && suggestion !== false ? button(`${clock(suggestion)}로 조정`,() => {
                overrides[overrideKey] = suggestion;
                persist("ebs_routine_overrides_v1",overrides);renderSchedule();
              },{class:"link-btn"}) : null,
              S.own(overrides,overrideKey) ? button("기본 시간 복원",() => {
                delete overrides[overrideKey];
                persist("ebs_routine_overrides_v1",overrides);renderSchedule();
              },{class:"link-btn"}) : null));
        }));
    }));
  }
  async function syncCalendar() {
    if (syncInFlight) return;
    syncInFlight = true;
    const status = $("calendar-status");
    status.textContent = "Google 캘린더 동기화 중";
    try {
      const response = await api("/api/calendar",{cache:"no-store"});
      if (!response.ok) throw Error();
      calendar = await response.json();
      $("calendar-connect").hidden = !calendar.configured || calendar.state === "ok";
      const time = calendar.lastSuccess ? calendarDates.format(new Date(calendar.lastSuccess)) : "없음";
      const authorizationFailed = new URLSearchParams(location.search).get("calendar") === "failed";
      const label = calendar.state === "ok" ? "동기화 완료" :
        calendar.state === "error" || authorizationFailed ? "동기화 실패" : "Google 캘린더 미연결";
      status.textContent = `${label} · 마지막 성공 ${time}`;
      renderSchedule();
    } catch {
      calendar = {...calendar, state:"error"};
      const time = calendar.lastSuccess ? calendarDates.format(new Date(calendar.lastSuccess)) : "없음";
      status.textContent = `동기화 실패 · 마지막 성공 ${time}`;
      renderSchedule();
    } finally {
      syncInFlight = false;
    }
  }
  $("calendar-sync").addEventListener("click",syncCalendar);

  const guides = [
    ["ch1","1쪽 목표·2쪽 단어 → 3쪽 오늘의 대화 → 4~5쪽 어법과 추가 용법 → 6쪽 응용",
      "단어의 성조·뜻을 확인하고 기본 어순에서 한 자리를 바꿉니다. 대화를 따라 말하고, 6쪽의 한국어를 보고 중국어를 인출한 뒤 고른 표현을 다시 복습합니다."],
    ["ch2","1쪽 生词 → 2~3쪽 课文 → 4쪽 본문 해설·5쪽 본문 해석 → 6쪽 이렇게 말해요",
      "번역을 가리고 긴 대화를 읽은 뒤 번호가 붙은 표현을 해설에 연결합니다. 6쪽 한국어 문장을 중국어로 바꿔 말합니다."],
    ["pe","1쪽 표현 연결 → 2~3쪽 Dialog 또는 Article과 해석 → 4~5쪽 Note·Pattern",
      "본문을 읽고 활용할 표현을 고릅니다. 교재의 지정 표현과 본문 추가 문형을 비교한 뒤, 맥락을 바꿔 자신의 문장으로 말합니다. 방송은 필요할 때 선택합니다."],
    ["spk","1쪽 Brainstorming → 2~3쪽 Speech Practice·토론 질문 → 4쪽 패턴 → 5쪽 대화",
      "한국어 스피치의 요점을 자신의 말로 구성하고, 영어 본문의 표현을 활용해 토론 질문에 답합니다."],
    ["lc","1쪽 첫 청취 → 2~4쪽 Listening PRACTICE → 5쪽 이해도 문항",
      "스크립트 없이 T/F를 풀고 놓친 구간만 다시 듣습니다. 이해도 문항의 답과 근거 PART를 함께 복습합니다."],
    ["ew","1~3쪽 단어·표현·도전 문장 → 4쪽 어순 영작 → 5쪽 정답·낭독·입영작",
      "초안을 정답과 대조해 어순을 교정합니다. 낭독한 뒤 영어 정답을 가리고 동일한 문장을 입으로 만듭니다."],
    ["jp1","1쪽 코어 복기 → 2쪽 단어 → 3~4쪽 집중 코어·문장 확장 → 5~6쪽 대화·외래어",
      "문형에 장소나 시간을 넣어 문장을 확장하거나 문답을 만듭니다. 장면 대화 따라 읽기와 가타카나 쓰기를 각각 연습합니다."],
  ];
  $("guide-grid").replaceChildren(...guides.map(([key,order,method]) => {
    const item = groups.get(key);
    return node("article",{class:"card guide-card"},node("h3",{},tag(item.lang === "zh" ? "1순위" : item.lang === "en" ? "2순위" : "3순위",item.lang)," " + item.name),
      text(order),node("p",{text:method}),button("학습 노트 보기",() => {
        selected.course=key;selected.issue="all";selected.lesson="all";selected.section="all";selected.search="";
        dueOnly=false;samplesOnly=false;origin="all";$("note-origin").value="all";
        $("note-search").value="";notePage=0;showTab("notes");renderNotes();
      }));
  }));

  renderProgress();
  renderNotes();
  renderSchedule();
  if (location.hash === "#schedule") showTab("schedule");
  if (!location.hash) showTab("notes");
  const coursePreview = /^#notes\/([a-z0-9]+)$/.exec(location.hash)?.[1];
  if (location.hash === "#notes" || groups.has(coursePreview)) showTab("notes");
  if (groups.has(coursePreview)) {
    selected.course = coursePreview;
    samplesOnly = true;
  }
  if (localPreview) {
    applyLibrary(preview);
    $("calendar-status").textContent = "오프라인 미리보기 · 캘린더 동기화는 로컬 서버에서 실행됩니다.";
  } else if (connectedSource()) {
    $("rescan").hidden = false;
    $("calendar-sync").hidden = false;
    refreshPDF();
    syncCalendar();
    const scanIfVisible = () => {
      if (!document.hidden && Date.now() - lastScan >= 60000) refreshPDF();
    };
    setInterval(scanIfVisible,60000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        syncCalendar();
        scanIfVisible();
      }
    });
  } else {
    $("library-status").textContent = "Mac 자동 연결 대기 중 · 이 Mac에서 EBS 자동연결을 한 번 실행해 주세요.";
    $("calendar-status").textContent = "개인 캘린더 연결은 로컬 서버에서 제공됩니다.";
  }
})();

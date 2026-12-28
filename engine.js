// commands.py のキーワード判定を、サーバーなしの公開版で動かすための移植。直すときは両方直す。
function makeEngine(scene, TOUR, GUIDE) {
  const VIEWS = scene.views;
  const BY_ID = Object.fromEntries(VIEWS.map(v => [v.id, v]));
  const BY_NAME = Object.fromEntries(VIEWS.map(v => [v.name, v]));
  const LABELS = {all: 'お住まい全体', '外観': '外観', 'パーディ': 'パーティールーム', '車庫': '車庫', LDK: '3階のLDK'};
  const TOPICS = [
    ['design', '設計思想', /設計|思想|コンセプト|こだわり|意図/],
    ['material', '材質', /材質|素材|材料|仕上げ|何ででき/],
    ['comfort', '快適性・暮らしやすさ', /快適|暮らし|住みやす|住み心地|使い勝手|使いやす/],
  ];
  const GROUPS = [
    [/車庫|ガレージ|駐車/, '車庫'],
    [/パー[ティデ]ィ|パーテー/, 'パーディ'],
    [/ldk|リビング|ダイニング|キッチン|3階|3f/, 'LDK'],
    [/外観|外から|建物の外|外を/, '外観'],
  ];
  const NUMBER = /(?<![0-9])0?([1-9])(?![0-9f階度°])/;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const inGroup = key => VIEWS.filter(v => v.name.includes(key));
  const areaOf = name => GROUPS.find(([, key]) => name.includes(key))[1];

  function focus(current, yaw, pitch, limit = 40) {
    if (!has(BY_ID, current)) return null;
    const points = GUIDE.points[BY_ID[current].name];
    if (yaw == null || pitch == null) return points[0][0];
    const rad = d => d * Math.PI / 180;
    const away = p => {
      const a = rad(pitch), b = rad(p[2]), c = rad(yaw - p[1]);
      const cos = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(c);
      return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
    };
    const best = points.reduce((m, p) => away(p) < away(m) ? p : m);
    return away(best) <= limit ? best[0] : null;
  }
  function explain(key, mode, topic = 'intro') {
    const s = GUIDE.subjects[key];
    const found = TOPICS.find(t => t[0] === topic);
    return `【${s.name}${found ? '｜' + found[1] : ''}】${s[topic][mode === 'sales' ? 1 : 0]}`;
  }
  const facts = key => { const s = GUIDE.subjects[key]; return `${s.name}。${s.material[0]}${s.design[0]}`; };
  function look(current, yaw, pitch, mode) {
    const key = focus(current, yaw, pitch);
    return {reply: !key ? '' : mode === 'sales' ? explain(key, mode) : facts(key), subject: key, speak: true};
  }
  const step = (name, say, yaw, pitch, fov) => ({view: BY_NAME[name].id, say, yaw, pitch, fov});
  function tour(value, mode) {
    const named = has(TOUR.tours, value);
    const names = named ? TOUR.tours[value] : [BY_ID[value].name];
    const label = named ? LABELS[value] : BY_ID[value].name.replace('パーディ', 'パーティー');
    const steps = [], told = new Set();
    names.forEach((n, i) => {
      const area = areaOf(n), script = TOUR.views[n];
      const limit = !named ? script.length : names.filter(m => areaOf(m) === area).length === 1 ? 2 : 1;
      let used = 0;
      for (const [index, [, yaw, pitch, fov]] of script.entries()) {
        if (used === limit) break;
        let say;
        if (mode === 'sales') say = TOUR.sales_views[n][index];
        else {
          const key = focus(BY_NAME[n].id, yaw, pitch, 180);
          if (told.has(key)) continue;
          told.add(key); say = facts(key);
        }
        steps.push(step(n, say, yaw, pitch, fov)); used++;
      }
      if (!used) steps.push(step(n, ...script[0]));  // 話が済んでいる場所も飛ばさない
      if (mode === 'sales' && named && (i + 1 === names.length || areaOf(names[i + 1]) !== area)) {
        const [ask, choices] = TOUR.asks[area];
        steps.push({ask, area: LABELS[area], choices: choices.map(c => ({label: c[0], ...step(c[2], c[1], c[3], c[4], c[5])}))});
      }
    });
    const reply = mode === 'sales' && has(TOUR.sales_intro, value) ? TOUR.sales_intro[value] : null;
    return [reply || `${label}をご案内します。`, steps];
  }
  function tourTarget(text, current) {
    if (!/案内|紹介|ツアー|説明|解説/.test(text)) return null;
    for (const [pattern, key] of GROUPS) {
      if (!pattern.test(text)) continue;
      const n = text.match(NUMBER), group = inGroup(key);
      return n && +n[1] <= group.length ? group[+n[1] - 1].id : key;
    }
    const here = has(BY_ID, current) ? current : VIEWS[0].id;
    if (/ここ|この|今の|いまの/.test(text)) return here;
    return /案内|紹介|ツアー|全体|全部/.test(text) ? 'all' : here;
  }
  function amount(text, value) {
    const vertical = value === 'up' || value === 'down';
    const n = text.match(/([0-9]{1,3})\s*(?:度|°)/);
    if (n && +n[1]) { const deg = Math.min(+n[1], vertical ? 85 : 360); return [deg, `${deg}度`]; }
    if (/少し|すこし|ちょっと|ちょい|やや|わずか/.test(text)) return [vertical ? 10 : 20, '少し'];
    if (/大きく|かなり|ぐっと|思いっ?きり/.test(text)) return [vertical ? 50 : 135, '大きく'];
    if (/斜め|ななめ/.test(text)) return [vertical ? 25 : 45, '斜めに'];
    return [null, ''];
  }
  function respond(message, current, mode = 'sales', yaw = null, pitch = null) {
    const text = message.normalize('NFKC').toLowerCase();
    const actions = [], said = [];
    const plain = reply => ({reply, actions: [], by: 'rules'});
    if (/止め|とめ|ストップ|待って/.test(text)) return plain('止めました。');
    const speed = /ゆっくり|そっと/.test(text) ? 'slow' : /速く|早く|さっと|素早/.test(text) ? 'fast' : null;
    if (/名前|あなたは(誰|だれ)|自己紹介/.test(text)) return {reply: 'ご案内役の健（けん）と申します。気になる所は何でも聞いてください。', actions: [], speak: true, by: 'rules'};
    if (/価格|値段|費用|いくら|坪|平米|面積|広さ|間取り図/.test(text)) return plain('価格や広さなどは、担当者に確認してご案内します。');
    for (const [topic, , pattern] of TOPICS) {
      if (!pattern.test(text)) continue;
      let move = [], view = current;
      for (const [group, key] of GROUPS) {
        const names = inGroup(key);
        if (group.test(text) && !names.some(v => v.id === current)) {
          view = names[0].id; yaw = pitch = null; move = [{type: 'goto', value: view}];
          break;
        }
      }
      const subject = focus(view, yaw, pitch, 180) || focus(view);
      if (subject) return {reply: explain(subject, mode, topic), actions: move, speak: true, by: 'rules'};
    }
    const target = tourTarget(text, current);
    if (target) { const [reply, steps] = tour(target, mode); return {reply, actions: [], steps, by: 'rules'}; }
    const go = v => { actions.push({type: 'goto', value: v.id}); said.push(`${v.name}へ移動します。`); };
    for (const [pattern, key] of GROUPS) {
      if (!pattern.test(text)) continue;
      const group = inGroup(key), n = text.match(NUMBER), ids = group.map(v => v.id);
      go(n && +n[1] <= group.length ? group[+n[1] - 1] : group[ids.includes(current) ? (ids.indexOf(current) + 1) % ids.length : 0]);
      break;
    }
    if (!actions.length && /次|隣|となり|他の場所|進んで/.test(text) && has(BY_ID, current))
      go(VIEWS[(VIEWS.findIndex(v => v.id === current) + 1) % VIEWS.length]);
    for (const [pattern, value, base] of [[/ぐる[っり]|一周|1周|見回|見渡|360/, 'around', '一周見渡します。'],
      [/右/, 'right', '右を向きます。'], [/左/, 'left', '左を向きます。'],
      [/後ろ|うしろ|振り返|反対|180\s*(?:度|°)/, 'back', '後ろを向きます。'],
      [/上|天井|見上げ/, 'up', '上を見ます。'], [/下|床|足元/, 'down', '下を見ます。']]) {
      if (!pattern.test(text)) continue;
      const action = {type: 'turn', value}; let label = base;
      if (['left', 'right', 'up', 'down'].includes(value)) {
        const [deg, word] = amount(text, value);
        if (deg) { action.deg = deg; label = word + label; }
      }
      actions.push(action); said.push(label);
      break;
    }
    if (/ズームアウト|引いて|縮小|広く|全体/.test(text)) { actions.push({type: 'zoom', value: 'out'}); said.push('引いて表示します。'); }
    else if (/ズーム|拡大|近く|アップ|寄って/.test(text)) { actions.push({type: 'zoom', value: 'in'}); said.push('拡大します。'); }
    if (speed) {
      actions.forEach(a => { if (a.type !== 'goto') a.speed = speed; });
      if (speed === 'slow' && actions.some(a => a.type !== 'goto')) said.splice(said.length - 1, 0, 'ゆっくり');
    }
    return {reply: said.join('') || '「車庫を見せて」「右を向いて」「拡大して」のように話しかけてください。', actions: actions.slice(0, 3), by: 'rules'};
  }
  return {look, respond};
}
if (typeof module !== 'undefined') module.exports = makeEngine;

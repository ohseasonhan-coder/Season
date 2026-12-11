// ─── 클라우드 동기화 (거래 단위) ───────────────────────────────────────────────
//
// 저장 위치
//   - 거래내역: app_transactions (거래 1건 = 1행)            docs/10_TRANSACTIONS_TABLE.sql
//   - 나머지(설정·계좌·자산·포트폴리오 등): asset_app_profiles.data (JSON, 거래 제외)
//
// 핵심 아이디어: "마지막으로 서버와 맞췄던 상태(base)"를 기기에 기억해 두고
//   - 올릴 때: base와 달라진 거래만 업로드 / base에 있었는데 사라진 거래만 삭제
//   - 받을 때: 서버·이 기기·base 세 가지를 비교(3-way merge)해서
//              양쪽에서 각각 추가한 거래가 모두 살아남게 병합
//   → 두 기기에서 동시에 거래를 추가해도 한쪽이 덮어써 사라지지 않음
//
// 안전장치
//   - 이 계정과 처음 동기화하는 기기에 서버에 없는 거래가 있으면 자동으로 합치지 않고
//     사용자에게 물어봄 (다른 계정으로 쓰던 기기의 데이터가 섞이는 것 방지)
//   - 자동 저장에서는 대량 삭제(20건 이상이면서 절반 이상)를 보류 → '저장' 버튼으로만 확정
//   - 1000건 넘는 거래도 나눠서 모두 조회

export const PROFILE_TABLE = "asset_app_profiles";
export const TX_TABLE = "app_transactions";
const PAGE = 1000;
const UPSERT_BATCH = 500;
const DELETE_BATCH = 200;
const BASE_PREFIX = "season-sync-base-v1:";

// ── 작은 유틸 ───────────────────────────────────────────────────────────────
// 키 순서와 무관한 JSON 문자열 (Postgres jsonb는 저장할 때 키 순서를 바꾸므로 필수)
export function stableStringify(v) {
  if (v === undefined || typeof v === "function") return undefined;
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map((x) => stableStringify(x) ?? "null").join(",") + "]";
  return "{" + Object.keys(v).sort()
    .filter((k) => v[k] !== undefined && typeof v[k] !== "function")
    .map((k) => JSON.stringify(k) + ":" + stableStringify(v[k])).join(",") + "}";
}

// 내용이 같은지 비교용 짧은 지문 (djb2 + 길이)
export function fingerprint(value) {
  const s = typeof value === "string" ? value : (stableStringify(value ?? null) ?? "null");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + "." + s.length.toString(36);
}

// 거래를 뺀 나머지 (lastSavedAt은 저장할 때마다 바뀌므로 비교에서 제외)
export function profileOf(data) {
  const { transactions, lastSavedAt, ...rest } = data || {};
  return rest;
}

const txList = (data) => (Array.isArray(data?.transactions) ? data.transactions.filter((t) => t && t.id) : []);
const toMap = (list) => new Map(list.map((t) => [String(t.id), t]));
// 같은 시각인지 (서버는 "+00:00", 앱은 "Z" 형식으로 줄 수 있음)
const sameTime = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);
const validDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? String(d) : null);

// ── 기기에 저장하는 base ────────────────────────────────────────────────────
export function makeBaseStore(storage) {
  const key = (userId) => BASE_PREFIX + userId;
  return {
    load(userId) {
      try { const raw = storage?.getItem(key(userId)); return raw ? JSON.parse(raw) : null; } catch { return null; }
    },
    save(userId, base) {
      try { storage?.setItem(key(userId), JSON.stringify(base)); } catch { /* 용량 부족 등은 무시: 다음 동기화 때 다시 맞춤 */ }
    },
    clear(userId) {
      try { storage?.removeItem(key(userId)); } catch { /* 무시 */ }
    },
  };
}

// ── 서버 읽기 ───────────────────────────────────────────────────────────────
async function fetchProfile(supabase, userId) {
  const { data, error } = await supabase.from(PROFILE_TABLE).select("data,updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("설정 불러오기 실패: " + error.message);
  return data || null;
}

async function fetchAllTransactions(supabase, userId) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(TX_TABLE).select("id,data").eq("user_id", userId)
      .order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error("거래 불러오기 실패: " + error.message);
    for (const row of data || []) all.push({ ...(row.data || {}), id: row.id });
    if (!data || data.length < PAGE) break;
  }
  return all;
}

// ── 3-way 병합 ──────────────────────────────────────────────────────────────
// server/local: 거래 배열, baseTx: {id: fingerprint} (마지막으로 서버와 맞춘 상태)
export function mergeTransactions(server, local, baseTx) {
  const S = toMap(server), L = toMap(local), P = baseTx || {};
  const keep = new Map();
  const stats = { fromServer: 0, localKept: 0, removedByServer: 0, removedLocally: 0 };

  const ids = new Set([...L.keys(), ...S.keys()]);
  for (const id of ids) {
    const s = S.get(id), l = L.get(id), p = P[id];
    const lChanged = !!l && (p === undefined || fingerprint(l) !== p);
    const sChanged = !!s && (p === undefined || fingerprint(s) !== p);
    if (l && s) {
      keep.set(id, lChanged ? l : s);                 // 이 기기에서 고쳤으면 이 기기 것, 아니면 서버 것
      if (!lChanged && sChanged) stats.fromServer++;
    } else if (l) {
      if (p !== undefined && !lChanged) stats.removedByServer++;   // 다른 기기에서 삭제됨
      else { keep.set(id, l); stats.localKept++; }                 // 이 기기에서 새로 추가/수정
    } else {
      if (p !== undefined && !sChanged) stats.removedLocally++;    // 이 기기에서 삭제함 → 올릴 때 서버에서도 삭제
      else { keep.set(id, s); stats.fromServer++; }                // 다른 기기에서 추가/수정
    }
  }

  // 순서: 이 기기 순서를 유지하고, 서버에서 새로 온 거래는 날짜순으로 뒤에
  const ordered = local.filter((t) => keep.has(String(t.id))).map((t) => keep.get(String(t.id)));
  const seen = new Set(ordered.map((t) => String(t.id)));
  const incoming = [...keep.values()].filter((t) => !seen.has(String(t.id)))
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  return { transactions: [...ordered, ...incoming], stats };
}

// ── 받기 (로그인 직후·'불러오기' 버튼) ───────────────────────────────────────
// 반환 status:
//   "new"      서버에 아무것도 없음 → 이 기기 데이터를 그대로 올리면 됨
//   "merged"   병합 완료 → data 사용
//   "choose"   이 계정과 처음 동기화하는 기기에 서버에 없는 거래가 있음 → 사용자에게 선택 받기
//              options.server(서버만) / options.merged(합치기)
//   "profile_conflict"  설정류를 양쪽에서 모두 고침 → options.local / options.server 중 선택
export async function pull({ supabase, userId, localData, baseStore, migrate = (d) => d }) {
  const base = baseStore.load(userId);
  const [profileRow, serverTxRaw] = await Promise.all([fetchProfile(supabase, userId), fetchAllTransactions(supabase, userId)]);

  // 예전 방식(JSON 안에 거래)으로 저장된 계정이면 그 거래를 서버 거래로 간주 → 다음 저장 때 테이블로 이전
  let serverTx = serverTxRaw;
  let legacyMigration = false;
  const legacyTx = Array.isArray(profileRow?.data?.transactions) ? profileRow.data.transactions.filter((t) => t && t.id) : [];
  if (serverTx.length === 0 && legacyTx.length > 0) { serverTx = legacyTx; legacyMigration = true; }

  const localTx = txList(localData);
  const serverProfile = profileRow?.data ? profileOf(profileRow.data) : null;
  const serverUpdatedAt = profileRow?.updated_at || null;

  if (!serverProfile && serverTx.length === 0) {
    // 새 계정: base를 '서버는 비어 있음'으로 두면 다음 저장 때 이 기기 데이터가 전부 올라감
    baseStore.save(userId, { profileHash: null, profileUpdatedAt: null, tx: {} });
    return { status: "new", data: localData };
  }

  const serverData = (extraTx) => migrate({ ...(serverProfile || profileOf(localData)), transactions: [...serverTx, ...(extraTx || [])] });
  const newBase = {
    // 예전 방식 계정은 설정 JSON 안에 거래 사본이 남아 있으므로, 다음 저장 때 거래를 뺀 설정을 다시 저장
    profileHash: serverProfile && !legacyMigration ? fingerprint(serverProfile) : null,
    profileUpdatedAt: serverUpdatedAt,
    // 이전 대상 거래는 아직 테이블에 없으므로 base에 넣지 않음 → 다음 저장 때 업로드됨
    tx: legacyMigration ? {} : Object.fromEntries(serverTx.map((t) => [String(t.id), fingerprint(t)])),
  };

  // 이 계정과 처음 동기화하는 기기
  if (!base) {
    const serverIds = new Set(serverTx.map((t) => String(t.id)));
    const localOnly = localTx.filter((t) => !serverIds.has(String(t.id)));
    const commit = () => baseStore.save(userId, newBase);
    // 계좌·예산·자산·설정이 서버와 다른지 — 이 기기에서 기록하던 사람이 처음 로그인하면,
    // 서버의 오래된 설정이 이 기기 최신 설정을 조용히 덮어쓰지 않도록 '이 기기 그대로'도 고를 수 있게 함
    const localProfile = profileOf(localData);
    const profileDiffers = !!serverProfile && localTx.length > 0 && fingerprint(localProfile) !== fingerprint(serverProfile);
    if (localOnly.length > 0 || profileDiffers) {
      const local = migrate({ ...localProfile, transactions: [...serverTx.filter((t) => !toMap(localTx).has(String(t.id))), ...localTx] });
      return { status: "choose", localOnlyCount: localOnly.length, profileDiffers, commit,
        localUpdatedAt: localData?.lastSavedAt || null, remoteUpdatedAt: serverUpdatedAt,
        options: { server: serverData(), merged: serverData(localOnly), local } };
    }
    commit();
    return { status: "merged", data: serverData(), legacyMigration };
  }

  // 거래: 자동 병합
  const { transactions, stats } = mergeTransactions(serverTx, localTx, legacyMigration ? {} : base.tx);

  // 설정류: 어느 쪽이 바뀌었는지 보고 결정
  const localProfile = profileOf(localData);
  const localChanged = fingerprint(localProfile) !== base.profileHash;
  const remoteChanged = !!serverProfile && !sameTime(serverUpdatedAt, base.profileUpdatedAt);
  const merged = (profile) => migrate({ ...profile, transactions });
  const commit = () => baseStore.save(userId, newBase);

  if (remoteChanged && localChanged && fingerprint(localProfile) !== fingerprint(serverProfile)) {
    return { status: "profile_conflict", stats, commit, localUpdatedAt: localData?.lastSavedAt || null, remoteUpdatedAt: serverUpdatedAt,
      options: { local: merged(localProfile), server: merged(serverProfile) } };
  }
  commit();
  return { status: "merged", stats, legacyMigration, data: merged(remoteChanged ? serverProfile : localProfile) };
}

// ── 올리기 (자동 저장·'저장' 버튼) ──────────────────────────────────────────
// manual=false(자동 저장)일 때는 대량 삭제를 보류
export async function push({ supabase, userId, data, baseStore, manual = false, now = () => new Date().toISOString() }) {
  const base = baseStore.load(userId);
  if (!base) return { ok: false, needsPull: true, message: "먼저 서버 데이터를 불러와야 합니다" };

  const result = { ok: true, profileSaved: false, upserted: 0, deleted: 0, heldDeletes: 0 };

  // 1) 설정류
  const profile = profileOf(data);
  const profileHash = fingerprint(profile);
  if (profileHash !== base.profileHash) {
    const stamp = now();
    const { error } = await supabase.from(PROFILE_TABLE)
      .upsert({ user_id: userId, data: profile, updated_at: stamp }, { onConflict: "user_id" });
    if (error) return { ...result, ok: false, message: "설정 저장 실패: " + error.message };
    base.profileHash = profileHash;
    base.profileUpdatedAt = stamp;
    baseStore.save(userId, base);
    result.profileSaved = true;
  }

  // 2) 거래: 바뀐 것만 업로드
  const local = txList(data);
  const changed = local.filter((t) => base.tx[String(t.id)] !== fingerprint(t));
  for (let i = 0; i < changed.length; i += UPSERT_BATCH) {
    const chunk = changed.slice(i, i + UPSERT_BATCH);
    const stamp = now();
    const rows = chunk.map((t) => ({ user_id: userId, id: String(t.id), date: validDate(t.date), data: t, updated_at: stamp }));
    const { error } = await supabase.from(TX_TABLE).upsert(rows, { onConflict: "user_id,id" });
    if (error) return { ...result, ok: false, message: "거래 저장 실패: " + error.message };
    for (const t of chunk) base.tx[String(t.id)] = fingerprint(t);
    baseStore.save(userId, base);
    result.upserted += chunk.length;
  }

  // 3) 거래: 이 기기에서 지운 것만 서버에서도 삭제
  const localIds = new Set(local.map((t) => String(t.id)));
  const removed = Object.keys(base.tx).filter((id) => !localIds.has(id));
  const baseCount = Object.keys(base.tx).length;
  const massDelete = removed.length >= 20 && removed.length >= baseCount * 0.5;
  if (removed.length && massDelete && !manual) {
    result.heldDeletes = removed.length;
    result.message = `거래 ${removed.length}건 삭제는 '저장' 버튼을 눌러야 서버에 반영됩니다`;
  } else {
    for (let i = 0; i < removed.length; i += DELETE_BATCH) {
      const chunk = removed.slice(i, i + DELETE_BATCH);
      const { error } = await supabase.from(TX_TABLE).delete().eq("user_id", userId).in("id", chunk);
      if (error) return { ...result, ok: false, message: "거래 삭제 실패: " + error.message };
      for (const id of chunk) delete base.tx[id];
      baseStore.save(userId, base);
      result.deleted += chunk.length;
    }
  }
  return result;
}

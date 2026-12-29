export function decide(fields, {name, universities, departments, year, autoApprove}) {
  const clean = value => typeof value === "string" ? value.normalize("NFKC").replace(/\s/g,"").toUpperCase() : "";
  const reasons = [];
  const dept = clean(fields.department?.value);
  if (dept === "IT계열") reasons.push("모집단위가 IT계열로만 표시되어 학과 배정 확인이 필요해요.");
  else if (dept.endsWith("계열")) reasons.push("계열 단위로 읽혀 소속 학과를 직접 확인해야 해요.");
  else if (!dept || !departments.some(d => clean(d) === dept)) reasons.push("모집단위에서 대상 학과를 확인할 수 없어요.");
  if (!["합격통지서","합격증","합격확인서"].includes(fields.title?.value)) reasons.push("합격증 제목을 확인해 주세요.");
  if (!universities.some(u => clean(u) && clean(u) === clean(fields.issuer?.value))) reasons.push("발급 학교를 확인해 주세요.");
  if (!fields.name?.value || clean(fields.name.value) !== clean(name)) reasons.push("성명과 신청자 이름을 대조해 주세요.");
  if (fields.year?.value !== year) reasons.push("대상 학년도와 합격 문장을 확인해 주세요.");
  if (!["title","name","department","issuer","year"].every(key => fields[key]?.clear === true)) {
    reasons.push("필수 글자가 흐리거나 잘렸거나 판독 확신도가 낮아요.");
  }
  const passed = reasons.length === 0;
  return {status: passed && autoApprove === true ? "approved" : "pending", passed, reasons};
}

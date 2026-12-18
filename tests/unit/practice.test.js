import test from "node:test";
import assert from "node:assert/strict";
import { practicePool, pickPractice, accuracyStats } from "../../src/features/quiz/practice.js";
const entry = (uid, folder, ...attempts) => ({
  folder, question: {uid, type:"single",question:"试题"+uid, image:"private-image", answer:"private-answer"},
  history: attempts.map(verdict=>({result:{verdict}})),note:"private-note"
});
const rows = [
  entry("a","英语 / 阅读","correct","incorrect","incorrect"),
  entry("b","英语 / 阅读 / 判断","partial","unanswered"),
  entry("c","英语 / 听力"),
  entry("d","英语考试","incorrect")
];

test("范围按一级学科限制、父子范围去重，当前列表独立限定",()=>{
  assert.deepEqual(practicePool([...rows,rows[0]],"英语",["英语 / 阅读","英语 / 阅读 / 判断"]),rows.slice(0,2));
  assert.deepEqual(practicePool(rows,"英语",[],new Set(["b","d"])), [rows[1]]);
  assert.deepEqual(practicePool(rows,"英语",[]),[]);
});
test("随机不重复，按错误率而非总次数，排除看过答案、空白和未评级记录", async()=>{
  const shuffled=await pickPractice(rows,4,"random");
  assert.equal(new Set(shuffled).size,4);
  const attempts=[...rows[1].history,{seen:true,result:{verdict:"correct"}},{result:{verdict:"ungraded"}}];
  assert.deepEqual(accuracyStats(attempts),{attempts:1,errors:1,rate:1});
  assert.deepEqual(await pickPractice(rows.slice(0,3),3,"errors"),[rows[1],rows[0],rows[2]]);
  for(const count of [0,1.5,5,NaN]) await assert.rejects(pickPractice(rows,count,"random"), /整数/);
});
test("AI 只返回候选编号，拒绝重复、越界、缺题和非整数，保留原题", async()=>{
  const ask=async message=>{
    assert.ok(!message.includes("private-"));
    return '{"ids":[2,1]}';
  };
  assert.deepEqual(await pickPractice(rows,2,"ai","练阅读",ask),[rows[1],rows[0]]);
  for(const ids of [[1,1],[0,1],[1,5],[1],[1,2,3],[1,"2"]])
    await assert.rejects(pickPractice(rows,2,"ai","练阅读",async()=>JSON.stringify({ids})),/题号/);
});
test("大题库先在本地缩小候选范围，找到排在末尾的目标题", async()=>{
  const many = Array.from({length:200},(_,i)=>entry(String(i),"数学"));
  many.at(-1).question.question="求三角形面积";
  const chosen = await pickPractice(many,1,"ai","练习三角形",async message=>{
    const candidates=JSON.parse(message.split("\n").at(-1)).questions;
    assert.equal(candidates.length,80);
    return JSON.stringify({ids:[candidates.find(c=>c.question.includes("三角形")).id]});
  });
  assert.equal(chosen[0],many.at(-1));
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";

const dir=await mkdtemp(join(tmpdir(),"artifact-package-"));
try{
  const [pkg]=JSON.parse(execFileSync("npm",["pack","./cli","--ignore-scripts","--json","--pack-destination",dir],{encoding:"utf8"}));
  assert.deepEqual(pkg.files.map((f: {path:string})=>f.path).sort(),["skills/artifact/SKILL.md","LICENSE","README.md","dist/artifact.mjs","dist/build.mjs","dist/device.mjs","package.json"].sort());
  assert.ok(pkg.size<32768,"CLI tarball exceeded 32 KiB");
  const home=join(dir,"home"),env:NodeJS.ProcessEnv={...process.env,HOME:home,USERPROFILE:home};
  for(const k of ["PI_CODING_AGENT_DIR","CLAUDE_CONFIG_DIR","ARTIFACT_ORIGIN"])delete env[k];
  execFileSync("npm",["install","--prefix",dir,"--no-audit","--no-fund",join(dir,pkg.filename)],{env});
  const bin=join(dir,"node_modules","@arhen","artifact");
  const help=execFileSync(process.execPath,[join(bin,"dist/artifact.mjs"),"--help"],{encoding:"utf8"});
  for(const command of ["login","start","open","upload","publish","logout"])assert.ok(help.includes(command),command+" missing from CLI help");
  const cli=(...args:string[])=>execFileSync(join(dir,"node_modules",".bin","artifact"),args,{env,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  const skill=cli("skill");assert.match(skill,/name: artifact/);
  const files=[".pi/agent",".claude",".agents"].map(root=>join(home,root,"skills","artifact","SKILL.md"));
  assert.match(cli("setup"),/No skill installed/);
  assert.match(cli("setup","none"),/Skipped/);
  assert.throws(()=>cli("setup","pi","unknown"));
  for(const f of files)await assert.rejects(readFile(f),{code:"ENOENT"});
  cli("setup","pi","claude");
  for(const f of files.slice(0,2))assert.equal(await readFile(f,"utf8"),skill);
  await assert.rejects(readFile(files[2]),{code:"ENOENT"});
  await writeFile(files[0],"local changes");
  assert.match(cli("setup","codex","pi"),/Kept existing/);
  assert.equal(await readFile(files[0],"utf8"),"local changes");
  assert.equal(await readFile(files[2],"utf8"),skill);
  assert.match(execFileSync(process.execPath,[join(bin,"dist/build.mjs"),"--help"],{encoding:"utf8"}),/artifact-build/);
  const compressed=gzipSync(await readFile(".cloudflare/output/v0/workers/default/bundle/index.js")).length;
  assert.ok(compressed<512*1024,"Worker bundle exceeded 512 KiB gzipped");
  console.log("Packed and installed CLI:",pkg.size,"bytes; Worker incl. editor:",compressed,"bytes gzipped.");
}finally{await rm(dir,{recursive:true,force:true});}

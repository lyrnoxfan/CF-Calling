// Run the actual publish step with no GitHub access, real tag changes or APK.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const workflow=readFileSync(new URL('../.github/workflows/android-release.yml',import.meta.url),'utf8');
const step=workflow.split('      - name: Publish rolling Android release\n')[1].split('\n      - name:')[0];
const script=step.split('        run: |\n')[1].replaceAll('${{ steps.version.outputs.version_name }}','4.0.0');

function publish(failures){
  // Avoid touching the local repository. All external commands are stubbed.
  return spawnSync('/bin/bash',['-c',`
    cd(){ [[ "$1" == android ]]; }
    git(){ echo abcdef0; }
    test(){ [[ "$1" == -f && "$2" == qingliao-android-4.0.0-release-abcdef0.apk ]]; }
    sleep(){ echo "wait $1"; }
    attempts=0
    gh(){
      echo "$*"
      if [[ "$1 $2" == "release create" ]]; then
        attempts=$((attempts+1))
        if (( attempts <= ${failures} )); then echo "HTTP 500" >&2; return 1; fi
      fi
    }
    ${script}
  `],{env:{GITHUB_SHA:'abcdef0123456789',PATH:'/nonexistent'},encoding:'utf8',timeout:3000});
}

test('a transient release failure retries publication without deleting the tag again',()=>{
  const result=publish(1);
  assert.equal(result.status,0,result.stderr);
  const lines=result.stdout.split('\n');
  assert.equal(lines.filter(s=>s.startsWith('release delete ')).length,1);
  const creates=lines.filter(s=>s.startsWith('release create '));
  assert.equal(creates.length,2);
  assert.equal(creates[0],creates[1]);
  assert.match(creates[1],/^release create android-latest --target abcdef0123456789 --prerelease /);
  assert.match(creates[1],/qingliao-android-4\.0\.0-release-abcdef0\.apk SHA256SUMS\.txt signature\.txt apk-manifest\.txt source-commit\.txt$/);
});

test('initial success publishes once and persistent errors fail after bounded retries',()=>{
  const ok=publish(0),failed=publish(10);
  assert.equal(ok.status,0);
  assert.equal(ok.stdout.match(/release create /g)?.length,1);
  assert.equal(failed.status,1);
  assert.equal(failed.stdout.match(/release create /g)?.length,3);
});

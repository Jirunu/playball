// Run with Groovy 4: groovy infra/jenkins/test-ci-policy.groovy
// Tests the actual Jenkinsfile snippets; does not emulate Jenkins scheduling or plugins.
def parts = ['fe', 'be', 'ai', 'contracts']
def shaA = 'a' * 40
def shaB = 'b' * 40
int checks = 0
def expectFailure = { Closure body ->
  boolean failed = false
  try { body() } catch (IllegalStateException ignored) { failed = true }
  assert failed
}
def section = { String source, String start, String end ->
  int offset = source.indexOf(start)
  assert offset >= 0
  offset += start.length()
  int finish = source.indexOf(end, offset)
  assert finish > offset
  source.substring(offset, finish)
}
def referenceResolve
parts.each { part ->
  def source = new File("infra/jenkins/Jenkinsfile.${part}.ci").getText('UTF-8')
  new GroovyShell().parse(source) // Groovy syntax only; Jenkins model validation is separate.
  assert source.contains('disableConcurrentBuilds()')
  assert !source.contains('abortPrevious: true')
  assert !source.contains('updateGitlabCommitStatus')
  assert source.contains("gitlabCommitStatus(name: '${part}-ci', builds: [[projectId: '1444105', revisionHash: statusCommit]])")
  assert source.contains("stage('Run CI') {\n      steps { script {")
  def resolve = section(source, "stage('Resolve Commit') { steps { script {", '\n    } } }')
  if (referenceResolve != null) assert resolve == referenceResolve
  referenceResolve = resolve
  def checkoutCode = section(source, "stage('Checkout Source') {\n      deleteDir()", "\n    }\n    stage('Check Changes')")
  def run = { List hooks, boolean manual, String parameter ->
    def environment = hooks ? new LinkedHashMap(hooks[0].variables) : [:]
    def binding = new Binding([
      env: environment,
      params: [CI_COMMIT_SHA: parameter],
      currentBuild: [getBuildCauses: { String kind ->
        kind.endsWith('GitLabWebHookCause') ? hooks.collect { it.cause } : (manual ? [[userId: 'test']] : [])
      }],
      echo: { ignored -> },
      error: { String message -> throw new IllegalStateException(message) }
    ])
    new GroovyShell(binding).evaluate(resolve)
    environment
  }
  def hook = { String action, String after, String lastCommit ->
    [[cause: [_class: 'com.dabsquared.gitlabjenkins.cause.GitLabWebHookCause', shortDescription: 'event'],
      variables: [gitlabSourceRepoHttpUrl: 'https://lab.ssafy.com/s15-blockchain-pred-sub1/S15P21A503.git',
                  gitlabActionType: action, gitlabAfter: after,
                  gitlabMergeRequestLastCommit: lastCommit, gitlabSourceBranch: 'develop']]]
  }
  def push = run(hook('PUSH', shaA, shaB), false, shaB)
  assert push.CI_COMMIT == shaA // Parameter and branch advancement cannot override event SHA.
  assert push.CI_IS_PUSH == 'true'
  assert push.CI_SOURCE_BRANCH == 'develop'
  def mr = run(hook('MERGE', shaB, shaA), false, shaB)
  assert mr.CI_COMMIT == shaA && mr.CI_IS_PUSH == 'false'
  assert run([], true, ' ' + shaA.toUpperCase() + ' ').CI_COMMIT == shaA
  assert run(hook('PUSH', shaA, shaB), true, shaB).CI_COMMIT == shaA
  [null, '', 'abc', '0' * 40, 'g' * 40, shaA + ';echo secret'].each { invalid ->
    expectFailure { run(hook('PUSH', invalid, shaB), false, shaB) }
    expectFailure { run(hook('MERGE', shaB, invalid), false, shaB) }
    expectFailure { run([], true, invalid) }
  }
  expectFailure { run([], false, shaA) }
  expectFailure { run(hook('TAG_PUSH', shaA, shaA), false, null) }
  expectFailure { run(hook('PUSH', shaA, shaA) * 2, false, null) }
  def foreign = hook('PUSH', shaA, shaA)
  foreign[0].variables.gitlabSourceRepoHttpUrl = 'https://lab.ssafy.com/foreign/S15P21A503.git'
  expectFailure { run(foreign, false, null) }
  ['gitlabSourceRepoHttpUrl', 'gitlabActionType', 'gitlabAfter'].each { key ->
    def missing = hook('PUSH', shaA, shaB)
    missing[0].variables.remove(key)
    expectFailure { run(missing, false, shaB) }
  }
  def fallbackUrl = hook('PUSH', shaA, shaB)
  fallbackUrl[0].variables.remove('gitlabSourceRepoHttpUrl')
  fallbackUrl[0].variables.gitlabSourceRepoURL = 'git@lab.ssafy.com:s15-blockchain-pred-sub1/S15P21A503.git'
  assert run(fallbackUrl, false, null).CI_COMMIT == shaA
  assert !source.contains('hooks[0].data')
  assert !source.contains('env[name]')
  if (part == 'fe') {
    def diagnostic = section(source, "stage('Diagnose GitLab Event') { steps { script {", '\n    } } }')
    [[:], hook('PUSH', shaA, shaB)[0].variables].each { variables ->
      def messages = []
      new GroovyShell(new Binding([
        env: variables,
        currentBuild: [getBuildCauses: { -> [hook('PUSH', shaA, shaB)[0].cause] }],
        echo: { message -> messages << message.toString() }
      ])).evaluate(diagnostic)
      assert messages.any { it.contains('cause count=1') }
      assert !messages.join('\n').contains(shaA)
      assert !messages.join('\n').contains('https://')
    }
  }
  def checkoutTest = { String actual, boolean unavailable ->
    def environment = [CI_COMMIT: shaA]
    def binding = new Binding([
      env: environment, scm: [userRemoteConfigs: [[url: 'configured-repository']]],
      checkout: { Map config ->
        assert config.branches == [[name: shaA]]
        assert config.userRemoteConfigs == [[url: 'configured-repository']]
        assert config.extensions[0].shallow == false
        if (unavailable) throw new IllegalStateException('Commit unavailable')
      },
      sh: { Map command -> assert command.script == 'git rev-parse HEAD'; actual },
      echo: { ignored -> },
      error: { String message -> throw new IllegalStateException(message) }
    ])
    new GroovyShell(binding).evaluate(checkoutCode)
    environment
  }
  assert checkoutTest(shaA, false).GIT_COMMIT == shaA
  expectFailure { checkoutTest(shaB, false) }
  expectFailure { checkoutTest(shaA, true) }
  def runtimeCode = section(source, "stage('Run CI') {\n      steps { script {", '\n      } }\n    }')
  def runtime = { String requested, boolean failCheckout ->
    def calls = []
    def environment = [CI_COMMIT: requested, CI_IS_PUSH: 'false', CI_SOURCE_BRANCH: 'feature/test']
    new GroovyShell(new Binding([
      env: environment,
      scm: [userRemoteConfigs: [[url: 'configured-repository']]],
      currentBuild: [currentResult: 'SUCCESS', getBuildCauses: { ignored -> [] }],
      echo: { ignored -> },
      error: { String message -> throw new IllegalStateException(message) },
      gitlabCommitStatus: { Map config, Closure body ->
        assert config.builds[0].revisionHash == shaA
        assert config.builds[0].projectId == '1444105'
        calls << 'status'
        body()
      },
      stage: { String name, Closure body -> calls << name; body() },
      deleteDir: { -> },
      checkout: { config ->
        assert calls[0] == 'status'
        if (failCheckout) throw new IllegalStateException('checkout failed')
      },
      sh: { command ->
        assert command instanceof Map // No verification shell runs when unchanged.
        command.script == 'git rev-parse HEAD' ? shaA : 1
      }
    ])).evaluate(runtimeCode)
    assert calls == ['status', 'Checkout Source', 'Check Changes']
  }
  runtime(shaA, false)
  expectFailure { runtime(null, false) }
  expectFailure { runtime('0' * 40, false) }
  expectFailure { runtime(shaA, true) }
  if (part in ['fe', 'be', 'ai']) {
    def gate = section(source, "def shouldDeploy = {", '\n    }')
    def allowed = { boolean manual, String iid, String branch, String pushEvent, String changed ->
      new GroovyShell(new Binding([
        env: [gitlabMergeRequestIid: iid, CI_SOURCE_BRANCH: branch, CI_IS_PUSH: pushEvent, PART_CHANGED: changed],
        currentBuild: [getBuildCauses: { ignored -> manual ? [[userId: 'test']] : [] }]
      ])).evaluate(gate)
    }
    assert allowed(false, '', 'develop', 'true', 'true')
    assert !allowed(true, '', 'develop', 'true', 'true')
    assert !allowed(false, '7', 'develop', 'true', 'true')
    assert !allowed(false, '', 'feature/example', 'true', 'true')
    assert !allowed(false, '', 'develop', 'false', 'true')
    assert !allowed(false, '', 'develop', 'true', 'false')
    assert source.contains('if (verifiedCommit != env.CI_COMMIT)')
    assert source.contains("string(name: 'GIT_COMMIT', value: verifiedCommit)")
    assert source.contains('wait: false')
    if (part == 'ai') assert source.contains("build job: 'pred-block-ai-cd'")
  }
  checks++
  println "PASS: ${part} CI event selection, validation, checkout and CD policy"
}
assert checks == 4
println 'PASS: all four Jenkinsfiles have identical commit resolution logic'

---
schemaVersion: 1
id: 20261228-nodejs-26-brotli-rce-ko
slug: nodejs-26-brotli-rce
title: Node.js 26.0 사용자가 지금 막아야 할 Brotli 취약점
description: 조작된 압축 데이터로 원격 코드 실행까지 이어질 수 있는 CVE-2026-111497이 Node.js 26.0.0부터 26.12.0까지 영향을 줍니다. 이후 보안 릴리스까지 고려하면 26.15.0 이상으로 올려야 합니다.
category: news
topic: security
tags:
  - nodejs
locale: ko
translationKey: 20261228-nodejs-26-brotli-rce
status: published
author: FrilLab
createdAt: "2026-12-27T18:02:29Z"
updatedAt: "2026-12-27T18:02:29Z"
publishedAt: "2026-12-27T18:02:29Z"
cover: null
video: null
sources:
  - title: Node.js 2026년 10월 보안 릴리스
    url: https://nodejs.org/en/blog/vulnerability/october-2026-security-releases
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: CVE-2026-111497의 원인, 영향 범위, 심각도와 패치 버전
  - title: CISA KEV 카탈로그
    url: https://www.cisa.gov/known-exploited-vulnerabilities-catalog
    publisher: CISA
    accessedAt: "2026-12-28"
    supports: 2026-10-27 등재, 랜섬웨어 악용 여부 미확인
  - title: NVD CVE-2026-111497
    url: https://nvd.nist.gov/vuln/detail/CVE-2026-111497
    publisher: NIST
    accessedAt: "2026-12-28"
    supports: Google이 매긴 CVSS 4.0 점수 9.2(Critical)
  - title: Node.js 26.0.0에 포함된 undici의 fetch 소스 코드
    url: https://github.com/nodejs/node/blob/v26.0.0/deps/undici/src/lib/web/fetch/index.js
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 내장 fetch가 br 응답을 node:zlib의 Brotli 디코더로 해제한다는 점
  - title: Node.js 2026년 6월 보안 릴리스
    url: https://nodejs.org/en/blog/vulnerability/june-2026-security-releases
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 26.3.1에서 수정된 항목 수
  - title: Node.js 2026년 7월 보안 릴리스
    url: https://nodejs.org/en/blog/vulnerability/july-2026-security-releases
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 26.5.1에서 수정된 항목 수
  - title: Node.js 2026년 11월 보안 릴리스
    url: https://nodejs.org/en/blog/vulnerability/november-2026-security-releases
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 26.13.1에서 수정된 항목과 CVE-2026-123864
  - title: Node.js 2026년 12월 보안 릴리스
    url: https://nodejs.org/en/blog/vulnerability/december-2026-security-releases
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 26.15.0에서 수정된 항목 수
  - title: Node.js 26.15.1 릴리스
    url: https://nodejs.org/en/blog/release/v26.15.1
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: 작성 시점의 최신 26.x 버전
  - title: Node.js 소개
    url: https://nodejs.org/en/about
    publisher: Node.js
    accessedAt: "2026-12-28"
    supports: Node.js의 정의
  - title: Brotli 압축
    url: https://developer.mozilla.org/en-US/docs/Glossary/Brotli_compression
    publisher: MDN
    accessedAt: "2026-12-28"
    supports: Brotli의 정의와 gzip과의 차이
aliases: []
origin:
  tool: claude-code
  artifactId: 2026-12-28-nodejs-26-brotli-rce
  aiAssisted: true
---

## 요약

- Node.js에 포함된 Brotli 디코더에서 메모리 범위를 벗어난 쓰기 취약점 **CVE-2026-111497**이 확인됐습니다. 프로세스 중단, 메모리 노출, 원격 코드 실행으로 이어질 수 있습니다.
- Node.js 26에서는 **26.0.0부터 26.12.0까지** 영향을 받고, 26.12.1에서 수정됐습니다. 22.x와 24.x도 영향을 받습니다.
- CISA는 2026년 10월 27일 이 취약점을 실제 악용이 확인된 취약점 목록(KEV)에 올렸습니다.
- 그 뒤로도 보안 릴리스가 두 번 더 나왔습니다. 지금 올린다면 26.12.1이 아니라 **26.15.0 이상**이 기준입니다.

:::details Node.js가 무엇인가요?
JavaScript를 브라우저 밖에서 실행하는 프로그램입니다. 주로 웹 서버와 개발 도구를 돌리는 데 씁니다. 이 글은 Node.js로 서버나 앱을 운영하는 사람에게 해당합니다.
:::

:::details Brotli가 무엇인가요?
데이터를 손실 없이 줄이는 압축 방식입니다. 널리 쓰이는 gzip보다 더 작게 줄이는 대신 압축은 더 느립니다. 웹에서는 `br`이라는 이름으로 표시되며, 서버가 응답을 줄여 보낼 때 씁니다.

Node.js에 기본으로 들어 있어, 따로 설치하지 않았어도 쓰고 있을 수 있습니다.
:::

## 무엇이 문제인가

Brotli 디코더는 잘못된 블록 전환을 만나면 형식 오류로 멈춰야 합니다. 그런데 이를 "입력이 더 필요하다"는 신호로 처리했고, 그 결과 8바이트짜리 내부 버퍼에 입력을 계속 덧붙이다가 버퍼 밖의 메모리까지 덮어썼습니다.

Node.js는 심각도를 High로, 취약점 번호를 발급한 Google은 CVSS 4.0 기준 9.2점(Critical)으로 평가했습니다.

## 내 서비스도 해당되나

공격자가 보낸 Brotli 데이터를 앱이 `node:zlib`로 해제하면 영향을 받습니다. 직접 호출한 코드가 없어도 안심할 수 없습니다. Node.js 26.0.0의 내장 `fetch`는 서버가 `br`로 압축해 보낸 응답을 같은 디코더로 자동 해제하기 때문입니다.

다음에 해당하면 먼저 점검하세요.

- 사용자가 입력한 URL이나 외부 서버를 `fetch`로 호출한다
- `Content-Encoding: br` 요청 본문을 받아 해제한다
- 업로드된 파일이나 메시지에 든 Brotli 데이터를 해제한다

## 어느 버전으로 올려야 하나

26.0.0에 머물러 있으면 아래 수정이 모두 빠져 있습니다. 항목 수는 각 공지에서 26.x가 영향 대상으로 표시된 것만 셌습니다.

| 보안 릴리스 | 26.x 수정 버전 | 수정 항목 | 그중 High |
|---|---|---|---|
| 2026년 6월 | 26.3.1 | 11 | 2 |
| 2026년 7월 | 26.5.1 | 10 | 2 |
| 2026년 10월 | 26.12.1 | 10 | 4 |
| 2026년 11월 | 26.13.1 | 16 | 7 |
| 2026년 12월 | 26.15.0 | 17 | 4 |

11월 릴리스에는 인증받지 않은 사용자가 HTTPS 서버의 메모리에서 TLS 개인 키나 다른 사용자의 요청을 읽을 수 있는 CVE-2026-123864도 포함됐습니다. 이 글을 쓰는 시점의 최신 버전은 26.15.1(LTS)입니다.

## 점검 방법

실행 중인 버전부터 확인합니다. 개발 PC뿐 아니라 컨테이너 이미지, CI, 서버리스 런타임도 함께 보세요.

```sh
node --version
```

코드에서 Brotli를 직접 해제하는 곳을 찾습니다.

```sh
grep -rnE "brotliDecompress|createBrotliDecompress" src
```

컨테이너는 태그를 고정해 두었다면 새 버전으로 바꾼 뒤 다시 빌드해야 합니다.

```dockerfile
FROM node:26.15.1-slim
```

## 확인되지 않은 것

- KEV 카탈로그에는 랜섬웨어 악용 여부가 미확인(Unknown)으로 표시돼 있습니다.
- KEV 등재는 Brotli 라이브러리를 기준으로 합니다. Node.js 앱을 노린 공격 사례는 이 글에서 따로 확인하지 않았습니다.
- 표의 항목 중에는 앞선 수정을 보완한 것도 있어, 합계가 서로 다른 취약점의 수를 뜻하지는 않습니다.

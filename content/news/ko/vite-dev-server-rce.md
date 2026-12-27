---
schemaVersion: 1
id: vite-dev-server-rce-ko
slug: vite-dev-server-rce
title: Vite 개발 서버 네트워크 노출 시 원격 코드 실행 주의
description: 개발 서버를 --host로 네트워크에 노출했다면 조작된 HTTP 요청만으로 코드가 실행될 수 있습니다. 영향 버전과 패치 버전을 정리했습니다.
category: news
topic: security
tags:
  - vite
locale: ko
translationKey: vite-dev-server-rce
status: draft
author: FrilLab
createdAt: "2026-12-21T12:35:13Z"
updatedAt: "2026-12-28T00:00:00Z"
publishedAt: null
cover: null
video: null
sources:
  - title: Vite GitHub 보안 권고 (GHSA-p4f5-76q4-ffq7)
    url: https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7
    publisher: Vite
    accessedAt: "2026-12-28"
    supports: 영향 조건, 결함 원인, 영향 버전과 패치 버전
  - title: CISA KEV 카탈로그
    url: https://www.cisa.gov/known-exploited-vulnerabilities-catalog
    publisher: CISA
    accessedAt: "2026-12-28"
    supports: CVE-2026-140097 등재 (2026-12-11 추가), 랜섬웨어 악용 여부 미확인
  - title: OSV (GHSA-p4f5-76q4-ffq7)
    url: https://osv.dev/vulnerability/GHSA-p4f5-76q4-ffq7
    publisher: OSV
aliases: []
origin:
  tool: daily-security-news
  artifactId: 2026-12-21-cve-2026-140097
  aiAssisted: true
---

## 요약

Vite의 리졸버 플러그인이 `__vite-browser-external`과 `__vite-optional-peer-dep` 가상 모듈을 생성할 때 URL에서 유래한 모듈 ID를 적절히 이스케이프하지 않아, 조작된 HTTP 요청으로 임의 코드 주입 및 원격 코드 실행(RCE)이 가능한 치명적 취약점이 확인되었습니다.

Vite가 모듈 코드를 신뢰하여 `server.fs` 파일 접근 검사를 우회하고 `new Worker`나 `import.meta.glob` 처리 중 코드를 평가하기 때문에, 개발 서버를 `--host`나 `server.host`로 네트워크에 노출한 환경에서는 프로젝트 외부 민감 파일 유출과 서버 측 임의 코드 실행으로 이어질 수 있습니다. 또한 CISA KEV 카탈로그에도 등재된 확인된 악용 대상입니다.

## 영향 버전과 패치

| 패키지 | 영향 버전 | 패치 버전 |
|---|---|---|
| vite | >= 4.0.0, < 6.4.6 | 6.4.6 |
| vite | >= 7.0.0, < 7.3.8 | 7.3.8 |
| vite | >= 8.0.0, < 8.1.7 | 8.1.7 |
| vite | >= 8.2.0, < 8.2.5 | 8.2.5 |
| vite | >= 8.3.0, < 8.3.7 | 8.3.7 |
| vite-plus | < 1.5.1 | 1.5.1 |

신뢰할 수 없는 네트워크에 개발 서버(`--host` / `server.host`)를 노출하지 마세요.

## 개발자 점검 체크리스트

1. `npm ls vite` 또는 lockfile에서 현재 Vite 버전이 6.4.6 / 7.3.8 / 8.1.7 / 8.2.5 / 8.3.7 이상인지 확인
2. package.json 스크립트와 vite.config에서 `--host` 또는 `server.host: true` / `0.0.0.0` 노출 설정 점검
3. 외부 네트워크나 공용 컨테이너 포트에 개발 서버가 바인딩되어 있다면 즉시 차단 후 패치 적용

## 제한 사항

- 랜섬웨어 캠페인 악용 여부는 CISA KEV 카탈로그 기준 Unknown(미확인) 상태입니다.
- 공식 권고문 기준 `--host` 또는 `server.host`로 네트워크에 노출하지 않은 로컬 전용 개발 서버는 직접 영향 범위에 해당하지 않습니다.

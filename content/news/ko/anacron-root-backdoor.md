---
schemaVersion: 1
id: 20261228-anacron-root-backdoor-ko
slug: anacron-root-backdoor
title: 데비안 anacron에서 1년 묵은 루트 백도어 발견, Ubuntu 26.10과 Kali도 영향
description: anacron 2.3-46부터 2.3-53까지 특정 파일을 루트 권한으로 실행하는 백도어(CVE-2026-159651)가 들어 있었습니다. 영향받는 배포판과 버전 확인, 업데이트 방법을 정리했습니다.
category: news
topic: security
tags:
  - debian
  - ubuntu
  - kali-linux
  - supply-chain
locale: ko
translationKey: 20261228-anacron-root-backdoor
status: draft
author: FrilLab
createdAt: "2026-12-28T12:00:00Z"
updatedAt: "2026-12-28T12:00:00Z"
publishedAt: null
cover: null
video: null
sources:
  - title: "oss-security: backdoor in upstream anacron since Dec 2025"
    url: https://www.openwall.com/lists/oss-security/2026/12/24/12
    publisher: Openwall
    accessedAt: "2026-12-28"
    supports: Google 보안팀의 최초 공개, 영향 버전, 백도어 동작 방식, 페이로드의 정체를 모른다는 점
  - title: Debian 보안 추적기 CVE-2026-159651
    url: https://security-tracker.debian.org/tracker/CVE-2026-159651
    publisher: Debian
    accessedAt: "2026-12-28"
    supports: bookworm과 trixie는 영향 없음, forky와 sid는 2.3-53.1에서 수정
  - title: USN-9926-1 Anacron vulnerability
    url: https://ubuntu.com/security/notices/USN-9926-1
    publisher: Ubuntu
    accessedAt: "2026-12-28"
    supports: Ubuntu 26.10의 수정 버전 2.3-50ubuntu1.1
  - title: Ubuntu CVE-2026-159651
    url: https://ubuntu.com/security/CVE-2026-159651
    publisher: Ubuntu
    accessedAt: "2026-12-28"
    supports: LTS 버전은 영향 없음, CVSS 7.0(High), 데스크톱에서 기본으로 루트 권한 실행
  - title: Kali 패키지 추적기 anacron
    url: https://pkg.kali.org/pkg/anacron
    publisher: Kali Linux
    accessedAt: "2026-12-28"
    supports: kali-rolling에 2.3-46이 들어온 날짜와 2.3-53.1이 들어온 날짜
  - title: 백도어가 추가된 anacron 커밋
    url: https://salsa.debian.org/debian/anacron/-/commit/2ae4c0027845700e4ac8a9031c1804a0b318c8eb
    publisher: Debian
    accessedAt: "2026-12-28"
    supports: 2025-12-15 작성, 작업 스크립트 해시 검사 기능으로 소개된 변경
  - title: 백도어를 되돌린 anacron 커밋
    url: https://salsa.debian.org/debian/anacron/-/commit/1a02eb9a1b1adfa23c789dfcfadab5324d498ad7
    publisher: Debian
    accessedAt: "2026-12-28"
    supports: 2026-12-24에 해당 변경 전체를 되돌림
  - title: anacron(8) 설명서
    url: https://manpages.debian.org/testing/anacron/anacron.8.en.html
    publisher: Debian
    accessedAt: "2026-12-28"
    supports: anacron의 역할과 cron과의 차이, 시스템이 자동으로 실행한다는 점
aliases: []
origin:
  tool: claude-code
  artifactId: 2026-12-28-anacron-root-backdoor
  aiAssisted: true
---

## 요약

- 데비안의 작업 예약 도구 anacron에서 의도적으로 심은 백도어 **CVE-2026-159651**이 발견됐습니다. 영향 버전은 **2.3-46부터 2.3-53까지**입니다.
- 데비안 testing(forky)과 unstable(sid), Ubuntu 26.10, Kali Linux가 영향을 받습니다. **데비안 12·13과 Ubuntu LTS는 영향이 없습니다.**
- 공격자가 시스템에 파일을 만들 수 있어야 하는 로컬 권한 상승 문제이며, 이것만으로 원격 침입이 되지는 않습니다.
- 수정 버전이 나와 있습니다. 해당 배포판을 쓴다면 지금 업데이트하세요.

:::details anacron이 무엇인가요?
리눅스에서 "하루에 한 번", "일주일에 한 번" 같은 정기 작업을 챙겨 주는 프로그램입니다. 비슷한 도구인 cron은 컴퓨터가 항상 켜져 있다고 보고 정해진 시각에 실행하지만, anacron은 꺼져 있던 동안 놓친 작업을 나중에 실행합니다.

사용자가 직접 실행하기보다 시스템이 자동으로 돌리는 경우가 많습니다. 그래서 이름을 처음 들어도 내 컴퓨터에 설치돼 있을 수 있습니다.
:::

## 무엇이 문제인가

anacron은 컴퓨터가 꺼져 있어 놓친 정기 작업을 나중에 실행해 주는 도구입니다. Ubuntu 26.10 데스크톱에서는 기본으로 루트 권한으로 실행됩니다.

백도어는 2025년 12월 15일에 작성된 "작업 스크립트 해시 검사" 기능 안에 숨어 있었습니다. anacron이 실행될 때 `/tmp`에 정해진 형식의 이름을 가진 4KB 파일이 있고, 그 SHA-256 해시가 코드에 숨겨 둔 값과 같으면 파일 내용을 루트 권한으로 실행합니다. 이 작업이 로그에 나타나지 않게 하는 변경도 함께 들어 있었습니다.

Google 보안팀이 데비안 패키지를 점검하다 발견해 2026년 12월 24일 공개했고, 데비안은 같은 날 문제의 변경을 모두 되돌렸습니다.

해시가 일치하는 파일은 사실상 백도어를 만든 사람만 가지고 있을 가능성이 큽니다. 심각도는 CVSS 3.1 기준 7.0(High)입니다.

## 내 시스템도 해당되나

| 배포판 | 영향 | 수정 버전 |
|---|---|---|
| Debian 12 (bookworm), 13 (trixie) | 없음 | 필요 없음 |
| Debian testing (forky), unstable (sid) | 있음 | 2.3-53.1 |
| Ubuntu 26.10 | 있음 | 2.3-50ubuntu1.1 |
| Ubuntu 26.04 LTS 이하 LTS | 없음 | 필요 없음 |
| Kali Linux (kali-rolling) | 있음 | 2.3-53.1 |

설치된 버전을 확인합니다. 패키지가 없다고 나오면 해당되지 않습니다.

```sh
dpkg-query -W anacron
```

Ubuntu 26.10의 수정 버전 `2.3-50ubuntu1.1`은 숫자만 보면 영향 범위 안에 있는 것처럼 보이지만, 백도어를 제거한 버전입니다.

## 업데이트 방법

Debian, Ubuntu, Kali 모두 같은 명령을 씁니다.

```sh
sudo apt update
sudo apt install --only-upgrade anacron
dpkg-query -W anacron
```

마지막 명령의 결과가 위 표의 수정 버전 이상인지 확인하세요. 이전 버전이 그대로 나오면 사용 중인 미러에 새 패키지가 아직 없을 수 있습니다.

바로 업데이트할 수 없고 anacron이 꼭 필요하지 않다면 제거하는 방법도 있습니다. 이 경우 꺼져 있던 동안 놓친 정기 작업이 실행되지 않을 수 있습니다.

```sh
sudo apt remove anacron
```

업데이트는 백도어를 없앨 뿐, 이미 실행된 것이 있다면 되돌리지 못합니다. 여러 사람이 로그인하거나 신뢰할 수 없는 코드를 실행하는 시스템에서 영향 버전을 썼다면 낯선 계정, 예약 작업, 서비스가 없는지도 점검하세요.

## 확인되지 않은 것

- 숨겨진 해시와 일치하는 파일의 정체는 알려지지 않았습니다. Google은 추가 코드를 실행하는 중간 단계일 것으로 추정합니다.
- 공개 글에는 실제 악용 사례가 나와 있지 않습니다. 악용이 없었다는 뜻은 아닙니다.
- 이 글은 백도어를 넣은 사람의 신원이나 배후를 다루지 않습니다. 확인된 정보가 없습니다.

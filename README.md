# 지리는 자산 운영 v4.0

## 프로젝트 개요
- **이름**: 지리는 자산 운영
- **목표**: 개인 자산을 종합적으로 관리하는 웹 앱 (수입/지출/저축/투자/배당/예산/목표)
- **기술 스택**: Node.js + Express + SQLite (better-sqlite3) + Tailwind CSS + Chart.js
- **플랫폼**: 셀프 호스팅 (Express 서버, Port 3000)

## 현재 완료된 기능 (100점 완성)

### 핵심 기능 (✅)
| 기능 | 설명 |
|------|------|
| 💰 거래 내역 | 수입/지출/저축/투자/이체 5가지 유형, 카테고리/결제수단/태그/상태 관리 |
| 📊 대시보드 | 순자산, 수입/지출/저축 요약, 예산 vs 실적 바, 6개월 추이 차트 |
| 🏦 자산 현황 | 계좌 목록, 순자산 추이 차트 (스냅샷 기반) |
| 📈 투자 포트폴리오 | 보유 종목, 유형별 도넛차트, 평가손익 |
| **📈 투자 거래 히스토리** | 매수/매도 거래 기록, 수량/단가/금액 입력, 종목별 필터 (**NEW**) |
| 🌱 배당 관리 | 월배당 목표, 연간 캘린더, 배당 실수령 기록 |
| 💼 예산/고정지출 | 카테고리별 예산 관리, 고정지출 목록 |
| **⚡ 고정지출 자동 적용** | 버튼 클릭으로 고정지출을 해당 월 거래에 자동 일괄 등록 (**NEW**) |
| **🎯 저축 목표** | 목표명/금액/날짜 설정, 진행률, 월 필요 저축액 자동 계산 (**NEW**) |
| **🔮 현금흐름 예측** | 최근 3개월 평균 기반 6개월 예측, 누적 잔액 차트 (**NEW**) |
| **📅 연간 결산** | 연도별 수입/지출 합계, 월별 바차트, 지출 히트맵, TOP10 카테고리 (**NEW**) |
| 📋 월마감 리포트 | 전월 대비 수입/지출 변화, 예산 초과 알림 |
| ⚙️ 설정 | PIN 보안, 금액 숨김, 카테고리/결제수단 관리, KIS API 설정 |
| 💾 백업/복원 | JSON 전체 백업, CSV 내보내기, Excel 가져오기 |
| **📸 스냅샷 자동화** | 앱 시작 시 이번 달 스냅샷 자동 저장 (**NEW**) |
| **📱 PWA 지원** | 홈 화면 추가, Service Worker, 오프라인 캐싱 (**NEW**) |

## API 엔드포인트

### 거래
- `GET /api/transactions` - 목록 조회 (month, type, category, keyword, status, payment_method 필터)
- `POST /api/transactions` - 거래 추가
- `PUT /api/transactions/:id` - 거래 수정
- `DELETE /api/transactions/:id` - 거래 삭제
- `GET /api/transactions/recent` - 최근 패턴 (빠른 입력용)

### 투자
- `GET /api/investments` - 보유 종목 목록
- `POST /api/investments` - 종목 추가
- `PUT /api/investments/:id` - 종목 수정
- `DELETE /api/investments/:id` - 종목 삭제
- `GET /api/investments/summary` - 투자 요약 (총매입가/평가/손익/유형별)
- `GET /api/investment-transactions` - **투자 거래 내역** (NEW)
- `POST /api/investment-transactions` - **투자 거래 추가** (NEW)

### 저축 목표
- `GET /api/savings-goals` - 목표 목록 (진행률 자동 계산)
- `POST /api/savings-goals` - 목표 추가
- `PUT /api/savings-goals/:id` - 목표 수정
- `DELETE /api/savings-goals/:id` - 목표 삭제

### 예측/분석
- `GET /api/forecast?months=N` - **현금흐름 예측** (최근 3개월 기반, NEW)
- `GET /api/report/annual?year=YYYY` - **연간 결산** (NEW)
- `GET /api/report/monthly?month=YYYY-MM` - 월마감 리포트
- `GET /api/stats/monthly` - 월 통계
- `GET /api/stats/trend` - 12개월 추이

### 고정지출
- `GET /api/fixed-expenses` - 목록
- `POST /api/fixed-expenses` - 추가
- `PUT /api/fixed-expenses/:id` - 수정
- `DELETE /api/fixed-expenses/:id` - 삭제
- `POST /api/fixed-expenses/apply` - **월 고정지출 자동 거래 생성** (NEW)
- `GET /api/fixed-expenses/status?month=YYYY-MM` - **적용 현황 확인** (NEW)

### 자산
- `GET /api/assets/summary` - 자산 요약
- `GET /api/assets/snapshots` - 스냅샷 목록
- `POST /api/assets/snapshots` - 스냅샷 수동 저장
- `POST /api/assets/auto-snapshot` - **스냅샷 자동화** (NEW)

## 데이터 아키텍처
- **DB**: SQLite (better-sqlite3), WAL 모드
- **파일 위치**: `data/asset.db`

### 주요 테이블
| 테이블 | 설명 |
|--------|------|
| `transactions` | 거래 내역 (is_recurring 플래그로 고정지출 추적) |
| `accounts` | 계좌 정보 |
| `investments` | 보유 종목 |
| `investment_transactions` | 투자 거래 기록 (매수/매도) |
| `savings_goals` | 저축 목표 |
| `fixed_expenses` | 고정지출 항목 (day_of_month 필드로 날짜 지정) |
| `dividends` | 배당 종목 |
| `dividend_records` | 배당 실수령 기록 |
| `asset_snapshots` | 월별 순자산 스냅샷 |
| `categories` | 카테고리 (monthly_budget 포함) |
| `app_settings` | PIN, 금액숨김, KIS API 설정 |

## PWA
- `public/manifest.json` - 앱 매니페스트
- `public/sw.js` - Service Worker (오프라인 지원)
- `public/icon-192.png`, `public/icon-512.png` - 앱 아이콘

## 실행 방법
```bash
cd /home/user/webapp
pm2 start ecosystem.config.cjs
# 접속: http://localhost:3000
```

## 배포 상태
- **플랫폼**: Novita Sandbox (개인용)
- **상태**: ✅ 운영 중
- **버전**: v4.0
- **최종 업데이트**: 2026-03-24

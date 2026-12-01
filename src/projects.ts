import type { Locale } from "./content";

type Localized = Record<Locale, string>;
export type Category = "ecosystem" | "tools" | "products" | "spatial" | "engineering";
export type Project = {
  id: string;
  name: string;
  category: Category;
  description: Localized;
  site: string;
  siteStatus: "planned" | "configured" | "endpoint";
  repository?: string;
};
const github = "https://github.com/FrilLab/";
const site = (subdomain: string) => "https://" + subdomain + ".frillab.com";
function project(id:string,name:string,subdomain:string,category:Category,en:string,ko:string,siteStatus:Project["siteStatus"]="planned"):Project {
  return {id,name,category,description:{en,ko},site:site(subdomain),siteStatus,repository:github+id};
}
// Public disclosure allowlist. Never derive repository URLs for private products.
export const projects: Project[] = [
  project("frilassets","FrilAssets","assets","ecosystem","Reviewed reusable models, images, materials and environments.","검토된 재사용 모델, 이미지, 재질 및 환경 에셋."),
  project("friladd","FrilAdd","add","ecosystem","Verified source and asset distribution CLI.","검증된 소스·에셋 배포 명령줄 도구."),
  project("frilcraft","FrilCraft","craft","ecosystem","Reusable web components and interactive scenes.","재사용 웹 컴포넌트와 인터랙티브 장면."),
  project("frilregistry","FrilRegistry","registry","ecosystem","Reviewed provider discovery and verification.","검토된 공급자 탐색 및 검증.","endpoint"),
  project("frilremotion","FrilRemotion","remotion","ecosystem","Early-stage motion and video source library.","초기 개발 단계의 모션 및 영상 소스 라이브러리."),
  {id:"frilstudio",name:"FrilStudio",category:"products",description:{en:"Digital invitations and interactive event experiences.",ko:"디지털 초대장과 인터랙티브 행사 경험."},site:site("studio"),siteStatus:"configured"},
  project("frillens","FrilLens","lens","tools","Frontend rendering resource inspector scaffold; capture is planned.","프론트엔드 렌더링 리소스 검사 도구의 초기 구현. 캡처 기능은 계획 중."),
  project("frilsub","FrilSub","sub","tools","Detect, extract and edit web video subtitles locally.","웹 영상 자막을 로컬에서 탐색·추출·편집."),
  project("frilvault","FrilVault","vault","tools","Local-first workspace knowledge and source-anchored notes.","로컬 우선 작업공간 지식 관리 및 소스 위치 기반 노트."),
  project("dustfril","DustFril","dust","tools","Development artifact analysis and cleanup; macOS distribution is under construction.","개발 산출물 분석 및 정리. macOS 배포 준비 중."),
  project("frilume","Frilume","ume","tools","Responsive Tistory blog skin.","반응형 티스토리 블로그 스킨."),
  project("frilday","FrilDay","day","products","Timer-first time planning and review.","타이머 중심의 시간 계획 및 회고."),
  project("sisyphus","Sisyphus Academy","sisyphus","products","Personal knowledge capture and structured enrichment.","개인 지식 수집 및 구조화."),
  project("copc-adapter","COPC Adapter","copc-adapter","spatial","Stream and visualize COPC point clouds.","COPC 포인트 클라우드 스트리밍 및 시각화."),
  project("copc-tiles","COPC Tiles","copc-tiles","spatial","Create standard 3D Tiles content from COPC sources.","COPC 소스로 표준 3D Tiles 콘텐츠 생성."),
  project("copc-tiles-validate","COPC Tiles Validate","copc-tiles-validate","spatial","Structural validation of local 3D Tiles assets.","로컬 3D Tiles 에셋 구조 검증."),
  project("Engineering-Standard","Engineering Standard","docs","engineering","Shared development and engineering conventions.","공통 개발 및 엔지니어링 표준."),
];
export function getProject(id:string):Project {
  const project=projects.find(p=>p.id===id);
  if(!project) throw new Error("Unknown public project: "+id);
  return project;
}
export const directoryCopy = {
  en:{title:"Project directory",intro:"Explore the ecosystem, visit service destinations and inspect public repositories. Planned websites may not resolve yet.",search:"Search projects",all:"All",ecosystem:"Ecosystem",tools:"Developer tools",products:"Products",spatial:"Spatial data",engineering:"Engineering",planned:"Website planned",configured:"Product address",endpoint:"Directory endpoint configured; website planned",github:"GitHub",visit:"Visit website",noResults:"No matching projects.",clear:"Clear search",workflow:"Explore the creation workflow",workflowHint:"Select a step to see its purpose and next action.",copy:"Copy commands",copied:"Copied",copyFailed:"Copy unavailable. Select the commands manually.",count:"projects"},
  ko:{title:"프로젝트 디렉터리",intro:"생태계를 탐색하고 서비스 주소로 이동하거나 공개 저장소를 확인하세요. 준비 중인 웹사이트는 아직 접속되지 않을 수 있습니다.",search:"프로젝트 검색",all:"전체",ecosystem:"생태계",tools:"개발 도구",products:"제품",spatial:"공간 데이터",engineering:"엔지니어링",planned:"웹사이트 준비 중",configured:"제품 주소",endpoint:"디렉터리 엔드포인트 설정됨 · 웹사이트 준비 중",github:"GitHub",visit:"웹사이트 이동",noResults:"일치하는 프로젝트가 없습니다.",clear:"검색 초기화",workflow:"제작 흐름 탐색",workflowHint:"단계를 선택하면 역할과 다음 작업을 확인할 수 있습니다.",copy:"명령 복사",copied:"복사 완료",copyFailed:"복사할 수 없습니다. 명령을 직접 선택해 주세요.",count:"개 프로젝트"},
} satisfies Record<Locale,Record<string,string>>;

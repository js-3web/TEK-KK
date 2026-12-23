// Opis danych. Każdy interfejs odpowiada jednej tabeli w bazie.
export type Id = string
export type ModuleKey = 'rysunki' | 'sprawy' | 'dokumenty' | 'harmonogram' | 'umowy' | 'faktury' | 'ustalenia' | 'ryzyka' | 'rozmowy'
export type Role = 'prezes' | 'kierownik_budowy' | 'inzynier' | 'projektant'
export type Perms = Partial<Record<ModuleKey, 0 | 1 | 2>>

export interface Profile { id: Id; full_name: string; email: string; position: string | null; phone: string | null; is_admin: boolean; active: boolean; must_change_password: boolean; team_access: number; created_at: string }
export interface OrgSettings { id: Id; name: string; nip: string | null; address: string | null }
export interface ProjectSettings { prep_days: number; tender_days: number; delivery_days: number; remind_days: number }
export interface Project { id: Id; code: string; name: string; address: string | null; client_name: string | null; status: 'przygotowanie' | 'w_realizacji' | 'zakonczony'; start_date: string | null; finish_date: string | null; description: string | null; settings: ProjectSettings; details: ProjectDetails; is_demo: boolean; created_at: string }
export interface ProjectContact { role: string; name: string; phone: string; email: string }
/** Dane wpisywane raz: lokalizacja, obiekt, formalności, kontakty i własne pola. */
export interface ProjectDetails { plots?: string; map?: string; access?: string; object?: string; area_built?: string; area_usable?: string; volume?: string; contract_no?: string; permit_no?: string; permit_date?: string; journal_no?: string; contacts?: ProjectContact[]; extra?: { label: string; value: string }[] }
export interface Milestone { id: Id; project_id: Id; name: string; due_date: string; description: string | null; done_on: string | null; created_at: string }
export interface Member { id: Id; project_id: Id; user_id: Id; role: Role; perms: Perms; created_at?: string }
export interface LoginLog { id: Id; user_id: Id; event: 'logowanie' | 'otwarcie'; device: string | null; at: string }
export interface Presence { id: Id; last_login_at: string | null; last_seen_at: string | null }
export interface Company { id: Id; name: string; nip: string | null; address: string | null; representative: string | null; contact_person: string | null; email: string | null; phone: string | null; branch: string | null; note: string | null; source: 'reczne' | 'ai'; confirmed: boolean }
export interface Drawing { id: Id; project_id: Id; number: string; title: string; branch: string; current_revision_id: Id | null; archived: boolean; created_at: string }
export interface DrawingRevision { id: Id; drawing_id: Id; project_id: Id; rev: string; rev_date: string | null; file_path: string; file_name: string; file_type: 'pdf' | 'dxf'; size: number | null; note: string | null; created_by: Id | null; created_at: string }
export interface Doc { id: Id; project_id: Id; title: string; category: string; visibility: Role[]; current_version_id: Id | null; note: string | null; created_by: Id | null; created_at: string }
export interface DocVersion { id: Id; document_id: Id; project_id: Id; label: string; version_date: string | null; file_path: string; file_name: string; mime: string | null; size: number | null; note: string | null; created_by: Id | null; created_at: string }
export type ContractStatus = 'do_przygotowania' | 'w_przygotowaniu' | 'wyslana' | 'podpisana' | 'zakonczona' | 'rozwiazana'
export interface Contract { id: Id; project_id: Id; number: string | null; kind: 'umowa' | 'zlecenie' | 'aneks'; direction: 'koszt' | 'przychod'; parent_id: Id | null; company_id: Id | null; subject: string; branch: string | null; value_net: number | null; vat_rate: number; currency: string; status: ContractStatus; sent_date: string | null; signed_date: string | null; start_date: string | null; end_date: string | null; retention_pct: number | null; payment_days: number | null; note: string | null; fields: Record<string, string>; document_id: Id | null; source: 'reczne' | 'ai'; confirmed: boolean; created_at: string }
export interface ContractTemplate { id: Id; name: string; branch: string | null; kind: string; file_path: string; file_name: string; fields: string[]; note: string | null; created_at: string }
export interface Task { id: Id; project_id: Id; uid: string | null; wbs: string | null; name: string; start_date: string | null; finish_date: string | null; baseline_start: string | null; baseline_finish: string | null; progress: number; is_milestone: boolean; is_summary: boolean; outline_level: number; sort: number; /** null = liczone z czasu trwania */ weight: number | null; progress_on: string | null; links: TaskLink[] }
/** FS: po zakończeniu poprzednika, SS: po jego rozpoczęciu, FF: koniec razem z końcem, SF: koniec po rozpoczęciu. lag w dniach roboczych. */
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF'
export interface TaskLink { id: Id; t: LinkType; lag: number }
export type ScopeStatus = 'do_policzenia' | 'policzone' | 'zapytanie' | 'negocjacje' | 'umowa' | 'wlasne'
export interface ScopeItem { id: Id; project_id: Id; lp: string | null; branch: string; name: string; description: string | null; unit: string | null; qty: number | null; task_id: Id | null; start_override: string | null; prep_days: number | null; tender_days: number | null; delivery_days: number | null; status: ScopeStatus; owner_id: Id | null; contract_id: Id | null; note: string | null; source: 'reczne' | 'import' | 'ai'; confirmed: boolean; sort: number }
export interface ScopeCost { id: Id; project_id: Id; budget_net: number | null }
export type IssueKind = 'uwaga' | 'zakres' | 'notatka' | 'zadanie' | 'ryzyko'
export type IssueStatus = 'nowa' | 'w_toku' | 'do_sprawdzenia' | 'zamknieta'
export type Shape = { t: 'rect'; x2: number; y2: number } | { t: 'ink'; pts: number[][] }
export interface Issue { id: Id; project_id: Id; num: number | null; kind: IssueKind; title: string; description: string | null; status: IssueStatus; weight: number; due_date: string | null; assignee_id: Id | null; company_name: string | null; location: string | null; drawing_id: Id | null; revision_id: Id | null; document_id: Id | null; page: number; x: number | null; y: number | null; space: 'pdf' | 'dxf' | 'img' | null; shape: Shape | null; probability: number | null; impact: number | null; mitigation: string | null; is_private: boolean; created_by: Id | null; created_at: string; updated_at: string; closed_at: string | null; closed_by: Id | null }
export interface IssueComment { id: Id; issue_id: Id; project_id: Id; kind: 'komentarz' | 'zmiana'; body: string; created_by: Id | null; created_at: string }
export type AlertStatus = 'nowy' | 'w_toku' | 'odlozony' | 'zamkniety'
export interface AlertState { id: Id; project_id: Id; key: string; status: AlertStatus; snooze_until: string | null; note: string | null }
export interface AlertRow { key: string; kind: string; severity: number; title: string; detail: string; due: string | null; module: ModuleKey; ref_table: string; ref_id: Id | null; status: AlertStatus; note: string | null; snooze_until: string | null }
export type DecisionSource = 'mail' | 'spotkanie' | 'telefon' | 'pismo' | 'zdjecie' | 'audio' | 'dokument' | 'inne'
export interface Decision { id: Id; project_id: Id; num: number | null; happened_on: string; happened_at: string | null; title: string; content: string | null; source: DecisionSource; participants: string | null; status: 'obowiazuje' | 'do_potwierdzenia' | 'nieaktualne'; ai_state: 'brak' | 'oczekuje' | 'gotowe'; created_by: Id | null; created_at: string }
export interface Invoice { id: Id; project_id: Id | null; direction: 'koszt' | 'przychod'; number: string; ksef_number: string | null; kind: string; issue_date: string | null; sale_date: string | null; due_date: string | null; seller_nip: string | null; seller_name: string | null; buyer_nip: string | null; buyer_name: string | null; net: number | null; vat: number | null; gross: number | null; currency: string; contract_id: Id | null; corrected_number: string | null; status: 'do_sprawdzenia' | 'zgodna' | 'rozbieznosc'; source: 'ksef' | 'reczna'; note: string | null; file_path: string | null; created_at: string }
export interface PlanRow { id: Id; contract_id: Id; project_id: Id; name: string; planned_date: string; amount_net: number; invoice_id: Id | null; skipped: boolean }
export interface AccountingRow { id: Id; period: string; direction: 'koszt' | 'przychod'; number: string; nip: string | null; name: string | null; issue_date: string | null; gross: number | null }
export interface Employee { id: Id; full_name: string; user_id: Id | null; position: string | null; limits: Record<string, { days?: number; carried?: number }>; active: boolean; note: string | null }
export type LeaveKind = 'wypoczynkowy' | 'na_zadanie' | 'okolicznosciowy' | 'bezplatny' | 'odbior_nadgodzin' | 'inna_nieobecnosc'
export interface Leave { id: Id; employee_id: Id; kind: LeaveKind; date_from: string; date_to: string; days: number; status: 'wniosek' | 'zatwierdzony' | 'odrzucony'; note: string | null; approved_by: Id | null }
export interface CalendarPeriod { id: Id; name: string; kind: 'ferie' | 'wakacje' | 'przerwa' | 'firma'; date_from: string; date_to: string }
export interface Advance { id: Id; employee_id: Id; project_id: Id | null; given_on: string; amount: number; purpose: string | null; returned: number; status: 'otwarta' | 'rozliczona'; settled_on: string | null }
export interface AdvanceItem { id: Id; advance_id: Id; spent_on: string; description: string; amount: number; created_by: Id | null }
export interface Attachment { id: Id; project_id: Id | null; parent_type: 'sprawa' | 'ustalenie' | 'umowa' | 'zaliczka' | 'zadanie_ai'; parent_id: Id; file_path: string; file_name: string; mime: string | null; size: number | null; created_by: Id | null; created_at: string }
export interface AiJob { id: Id; project_id: Id; kind: 'ustalenia' | 'zakres' | 'umowa' | 'umowy_pliki' | 'kontrahenci' | 'rewizja' | 'ryzyka' | 'inne'; title: string; instruction: string | null; ref_type: string | null; ref_id: Id | null; status: 'oczekuje' | 'w_toku' | 'gotowe' | 'blad'; result: string | null; created_at: string; finished_at: string | null }
export interface Activity { id: Id; project_id: Id; user_id: Id | null; module: ModuleKey; action: string; label: string | null; ref_id: Id | null; at: string }

export interface ChatRoom { id: Id; project_id: Id; name: string | null; is_general: boolean; last_message_at: string | null; created_by: Id | null; created_at: string }
export interface ChatMember { id: Id; room_id: Id; user_id: Id; created_at: string }
export type LinkTable = 'drawings' | 'issues' | 'documents' | 'contracts' | 'invoices' | 'decisions' | 'schedule_tasks' | 'scope_items'
export interface ChatLink { t: LinkTable; id: Id }
export interface ChatFile { file_path: string; file_name: string; mime: string | null; size: number | null }
export interface ChatMessage { id: Id; room_id: Id; project_id: Id; kind: 'wiadomosc' | 'zmiana'; body: string; links: ChatLink[]; files: ChatFile[]; reply_to: Id | null; is_ai: boolean; deleted_at: string | null; created_by: Id | null; created_at: string }
export interface ChatRead { id: Id; room_id: Id; user_id: Id; last_read_at: string; muted: boolean }

export interface Tables {
  profiles: Profile; org_settings: OrgSettings; projects: Project; project_members: Member; presence: Presence
  companies: Company; drawings: Drawing; drawing_revisions: DrawingRevision; documents: Doc; document_versions: DocVersion
  contracts: Contract; contract_templates: ContractTemplate; schedule_tasks: Task; scope_items: ScopeItem; scope_costs: ScopeCost; milestones: Milestone
  issues: Issue; issue_comments: IssueComment; alert_states: AlertState; decisions: Decision
  invoices: Invoice; payment_plan: PlanRow; accounting_rows: AccountingRow
  employees: Employee; leaves: Leave; calendar_periods: CalendarPeriod; advances: Advance; advance_items: AdvanceItem
  attachments: Attachment; ai_jobs: AiJob; activity: Activity
  chat_rooms: ChatRoom; chat_room_members: ChatMember; chat_messages: ChatMessage; chat_reads: ChatRead
}
export type TableName = keyof Tables
export const TABLES: TableName[] = ['profiles', 'org_settings', 'projects', 'project_members', 'presence', 'companies', 'drawings', 'drawing_revisions', 'documents', 'document_versions', 'contracts', 'contract_templates', 'schedule_tasks', 'milestones', 'scope_items', 'scope_costs', 'issues', 'issue_comments', 'alert_states', 'decisions', 'invoices', 'payment_plan', 'accounting_rows', 'employees', 'leaves', 'calendar_periods', 'advances', 'advance_items', 'attachments', 'ai_jobs', 'activity', 'chat_rooms', 'chat_room_members', 'chat_messages', 'chat_reads']

export const demoStages = ['Requested', 'Approval Pending', 'Approved', 'Scheduled', 'Dispatched',
  'Demonstration In Progress', 'Completed', 'Return Pending', 'Returned', 'Cancelled', 'Rejected'] as const;
export type DemoStatus = typeof demoStages[number];
export const equipmentConditions = ['Excellent / Ready', 'Good / Minor Wear', 'Needs Calibration', 'Damaged / Repair Required'] as const;
export type EquipmentCondition = typeof equipmentConditions[number];
export type FleetStatus = 'Available' | 'Reserved' | 'In Transit' | 'At Customer Site' | 'Under Maintenance' | 'Retired';

export interface DemoEquipment {
  placement_history?: {started:string;returned:string;site:string;outcome:string}[];
  id: string; equipment_id: string; product_id: string; product_model: string; serial_number: string;
  base_location: string; current_location: string; availability_status: FleetStatus; equipment_condition: EquipmentCondition;
  responsible_employee_id: string | null; custodian: string | null; accessories_checklist: string | null;
  last_calibration_date: string | null; version: number;
}

export interface Demonstration {
  id: string; demo_code: string; customer_id: string; customer_name: string; site_id: string | null; site_name: string | null;
  related_lead_id: string | null; product_id: string; product_model: string; equipment_id: string | null; serial_number: string | null;
  responsible_salesperson_id: string; salesperson: string | null; responsible_service_engineer_id: string | null; engineer: string | null;
  purpose: string; status: DemoStatus; approval_status: 'Pending Approval' | 'Approved' | 'Rejected';
  requested_start_date: string; expected_duration_days: number; expected_return_date: string; buffer_days: number;
  dispatch_date: string | null; courier_or_vehicle_details: string | null; actual_start_date: string | null;
  actual_return_date: string | null; return_condition: EquipmentCondition | null; missing_or_damaged_accessories: string | null;
  customer_feedback: string | null; ease_of_use_rating: number | null; technical_feedback: string | null;
  site_compatibility: string | null; accessories_used: string | null; expected_order_probability: number | null;
  estimated_order_quantity: number | null; estimated_order_date: string | null; reason: string | null;
  created_at: string; version: number; overdue_days: number; can_sell: boolean; can_service: boolean; can_approve: boolean;
}

export interface DemoBooking {
  id: string | null; equipment_id: string; from: string; through: string; expected_return_date: string; label: string; occupied: boolean;
}

export interface DemoAvailability {
  id: string; equipment_id: string; serial_number: string;
  conflict: { customer: string | null; rep: string | null; from: string; through: string; occupied: boolean } | null;
}

export interface DemoExtension {
  id: string; previous_return_date: string; requested_return_date: string; extension_days: number; justification: string;
  requested_by: string; requester: string; requested_at: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  decision_reason: string | null; approver: string | null; decided_at: string | null;
}

interface DemoEvent {
  version: number; actor: string | null; event_type: string; from_status: string | null; to_status: DemoStatus;
  occurred_at: string; details: { reason?: string; previous_return?: string; proposed_return?: string };
}

export interface DemoDetail { today: string; record: Demonstration; events: DemoEvent[]; extensions: DemoExtension[] }
export interface DemoSettings { buffer_days: number; reminder_days: number[] }
export interface DemoChoice { id: string; title: string; customer_id?: string | null }
export interface DemoStaff extends DemoChoice { can_assign_sales: boolean; can_create: boolean; can_service: boolean }

export interface DemoWorkspace {
  today: string; actor: string; manage: boolean; admin: boolean; can_request: boolean; settings: DemoSettings;
  kpis: { at_hospitals: number; pending: number; available: number; overdue: number };
  rows: Demonstration[]; units: DemoEquipment[]; bookings: DemoBooking[];
  products: DemoChoice[]; customers: DemoChoice[]; sites: DemoChoice[]; leads: DemoChoice[]; staff: DemoStaff[];
  legacy: { id: string; title: string; status: string; created_at: string; details: { outcome?: string; product_summary?: string } }[];
}

export const demoActions = {
  request: 'Request Demonstration', submit: 'Submit for approval', approve: 'Approve & assign unit', reject: 'Reject request',
  edit_booking: 'Edit booking dates',
  schedule: 'Schedule', reassign_unit: 'Change equipment unit', dispatch: 'Dispatch', start: 'Mark In Progress',
  customer_feedback: 'Log customer feedback', technical_feedback: 'Log technical feedback', complete: 'Complete & Log Feedback',
  queue_return: 'Mark return pending', return: 'Record return inspection', cancel: 'Cancel request',
  request_extension: 'Request Demo Extension', approve_extension: 'Approve extension', reject_extension: 'Reject extension',
  add_history:'Add past demonstration', save_unit: 'Save equipment unit', settings: 'Save demo settings',
} as const;
export type DemoAction = keyof typeof demoActions;

const dateFormatter = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
export const demoDate = (value?: string | null) => value ? dateFormatter.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : '—';

export function addDemoDays(value: string, days: number): string {
  const instant = Date.parse(`${value}T00:00:00Z`) + days * 86400000;
  return Number.isFinite(instant) ? new Date(instant).toISOString().slice(0, 10) : '';
}

export function demoProbability(value: number | null): string | null {
  return value === null ? null : `${value >= 75 ? 'High' : value >= 40 ? 'Medium' : 'Low'} (${value}%)`;
}

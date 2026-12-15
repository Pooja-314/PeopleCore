import { PrismaClient, RoleCode, EmploymentStatus, EmploymentType, ShiftType, LeaveRequestStatus, PayrollRunStatus } from '@prisma/client';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// Deterministic pseudo-random generator for reproducible synthetic data
function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deterministic 64-dim normalized embedding vector for mock/pgvector RAG
export function computeDeterministicEmbedding(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);

  for (const token of tokens) {
    const hash = crypto.createHash('sha256').update(token).digest();
    for (let i = 0; i < 4; i++) {
      const idx = hash[i] % dims;
      const sign = hash[i + 4] % 2 === 0 ? 1 : -1;
      vec[idx] += sign * 1.0;
    }
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

const PERMISSIONS: Array<{ code: string; module: string; description: string }> = [
  { code: 'employees:read', module: 'employees', description: 'View employee directory and profiles' },
  { code: 'employees:write', module: 'employees', description: 'Create and update employee lifecycle records' },
  { code: 'organization:read', module: 'organization', description: 'View departments, teams, designations, org chart' },
  { code: 'organization:write', module: 'organization', description: 'Manage organization structure' },
  { code: 'onboarding:read', module: 'onboarding', description: 'View onboarding/offboarding checklists' },
  { code: 'onboarding:write', module: 'onboarding', description: 'Manage onboarding/offboarding workflows' },
  { code: 'attendance:punch', module: 'attendance', description: 'Check-in and check-out for self' },
  { code: 'attendance:read_team', module: 'attendance', description: 'View team attendance records' },
  { code: 'attendance:manage', module: 'attendance', description: 'Manage shifts, holidays, and approve attendance corrections' },
  { code: 'leaves:apply', module: 'leaves', description: 'Submit and cancel own leave requests' },
  { code: 'leaves:approve_team', module: 'leaves', description: 'Approve or reject direct report leave requests' },
  { code: 'leaves:approve_all', module: 'leaves', description: 'Final HR approval and policy management for leave' },
  { code: 'salary:read', module: 'payroll', description: 'View employee salary structures' },
  { code: 'salary:write', module: 'payroll', description: 'Configure salary components and employee compensation' },
  { code: 'payroll:read', module: 'payroll', description: 'View payroll runs and reconciliation reports' },
  { code: 'payroll:run', module: 'payroll', description: 'Execute, validate, and export payroll runs' },
  { code: 'payroll:approve', module: 'payroll', description: 'Approve and finalize payroll runs' },
  { code: 'payslips:read_own', module: 'payslips', description: 'View and download own payslips' },
  { code: 'payslips:read_all', module: 'payslips', description: 'View all employee payslips' },
  { code: 'performance:read', module: 'performance', description: 'View own goals and performance reviews' },
  { code: 'performance:review_team', module: 'performance', description: 'Conduct manager assessments for direct reports' },
  { code: 'performance:manage', module: 'performance', description: 'Manage performance cycles and calibration' },
  { code: 'documents:read', module: 'documents', description: 'View authorized documents' },
  { code: 'documents:write', module: 'documents', description: 'Upload and manage employee documents' },
  { code: 'analytics:read', module: 'analytics', description: 'Access workforce analytics dashboards' },
  { code: 'audit:read', module: 'audit', description: 'Inspect immutable security and operational audit logs' },
  { code: 'integrations:manage', module: 'integrations', description: 'Manage integrations and view delivery logs' },
  { code: 'ai:query', module: 'ai', description: 'Query the PeopleCore AI assistant' },
  { code: 'ai:manage', module: 'ai', description: 'Ingest, re-index, and revoke AI knowledge documents' },
  { code: 'agent:run', module: 'ai', description: 'Trigger stateful HR workforce agent workflows' },
  { code: 'agent:approve', module: 'ai', description: 'Approve or reject human-in-the-loop agent proposals' },
  { code: 'admin:manage', module: 'admin', description: 'Manage users, roles, feature flags, and system settings' },
];

const ROLE_PERMISSION_MAP: Record<RoleCode, string[]> = {
  EMPLOYEE: [
    'employees:read',
    'organization:read',
    'onboarding:read',
    'attendance:punch',
    'leaves:apply',
    'payslips:read_own',
    'performance:read',
    'documents:read',
    'ai:query',
  ],
  MANAGER: [
    'employees:read',
    'organization:read',
    'onboarding:read',
    'attendance:punch',
    'attendance:read_team',
    'leaves:apply',
    'leaves:approve_team',
    'payslips:read_own',
    'performance:read',
    'performance:review_team',
    'documents:read',
    'analytics:read',
    'ai:query',
    'agent:run',
    'agent:approve',
  ],
  HR_OFFICER: [
    'employees:read',
    'employees:write',
    'organization:read',
    'organization:write',
    'onboarding:read',
    'onboarding:write',
    'attendance:punch',
    'attendance:read_team',
    'attendance:manage',
    'leaves:apply',
    'leaves:approve_team',
    'leaves:approve_all',
    'payslips:read_own',
    'performance:read',
    'performance:review_team',
    'performance:manage',
    'documents:read',
    'documents:write',
    'analytics:read',
    'audit:read',
    'ai:query',
    'ai:manage',
    'agent:run',
    'agent:approve',
  ],
  PAYROLL_SPECIALIST: [
    'employees:read',
    'organization:read',
    'attendance:punch',
    'attendance:read_team',
    'leaves:apply',
    'salary:read',
    'salary:write',
    'payroll:read',
    'payroll:run',
    'payroll:approve',
    'payslips:read_own',
    'payslips:read_all',
    'documents:read',
    'analytics:read',
    'integrations:manage',
    'ai:query',
  ],
  ADMIN: PERMISSIONS.map((p) => p.code),
};

const FIRST_NAMES = [
  'Aarav', 'Maya', 'Liam', 'Sophia', 'Noah', 'Priya', 'Ethan', 'Olivia', 'Lucas', 'Ananya',
  'Mason', 'Elena', 'Arjun', 'Chloe', 'Logan', 'Zara', 'James', 'Nadia', 'Benjamin', 'Hana',
  'Daniel', 'Isabella', 'Rohan', 'Grace', 'Henry', 'Meera', 'Owen', 'Camila', 'Alexander', 'Layla',
  'Sebastian', 'Aisha', 'Jack', 'Aria', 'Samuel', 'Diya', 'Matthew', 'Freya', 'David', 'Kavya',
];

const LAST_NAMES = [
  'Sharma', 'Patel', 'Anderson', 'Chen', 'Rodriguez', 'Kim', 'Okafor', 'Bennett', 'Nakamura', 'Gupta',
  'Morrison', 'Silva', 'Kowalski', 'Alvarez', 'Singh', 'Harper', 'Lindqvist', 'Mensah', 'Walsh', 'Nair',
  'Reynolds', 'Hussain', 'Brooks', 'Tanaka', 'Foster', 'Desai', 'Sullivan', 'Rossi', 'Carter', 'Mehta',
];

async function main() {
  console.log('Seeding PeopleCore Enterprise HRMS database...');
  const rand = mulberry32(20261215);
  const passwordHash = await bcrypt.hash('PeopleCore@2026!', 10);

  // 1. Permissions
  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: perm,
    });
  }
  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  // 2. Primary Tenant (Acme Verdant Corp) & Secondary Tenant (Globex Isolation Test Tenant)
  const tenant = await prisma.tenant.upsert({
    where: { code: 'ACME' },
    update: {},
    create: {
      code: 'ACME',
      name: 'Acme Verdant Technologies',
      timezone: 'America/New_York',
      currency: 'USD',
    },
  });

  const tenant2 = await prisma.tenant.upsert({
    where: { code: 'GLOBEX' },
    update: {},
    create: {
      code: 'GLOBEX',
      name: 'Globex Isolation Sandbox',
      timezone: 'UTC',
      currency: 'USD',
    },
  });

  // 3. Roles & RolePermissions for both tenants
  const roleMap = new Map<RoleCode, string>();
  const roleMap2 = new Map<RoleCode, string>();

  for (const t of [
    { rec: tenant, map: roleMap },
    { rec: tenant2, map: roleMap2 },
  ]) {
    for (const code of Object.keys(ROLE_PERMISSION_MAP) as RoleCode[]) {
      const role = await prisma.role.upsert({
        where: { tenantId_code: { tenantId: t.rec.id, code } },
        update: {},
        create: {
          tenantId: t.rec.id,
          code,
          name: code.replace('_', ' '),
          description: `Enterprise ${code.replace('_', ' ')} role`,
        },
      });
      t.map.set(code, role.id);

      for (const permCode of ROLE_PERMISSION_MAP[code]) {
        const permissionId = permByCode.get(permCode);
        if (permissionId) {
          await prisma.rolePermission.upsert({
            where: { roleId_permissionId: { roleId: role.id, permissionId } },
            update: {},
            create: { roleId: role.id, permissionId },
          });
        }
      }
    }
  }

  // 4. Departments, Teams, Designations
  const deptDefs = [
    { code: 'ENG', name: 'Engineering', description: 'Core platform, backend, frontend, and AI systems' },
    { code: 'PROD', name: 'Product & Design', description: 'Product management, UX research, and design systems' },
    { code: 'HR', name: 'People Operations', description: 'Talent acquisition, HRBP, and employee lifecycle' },
    { code: 'FIN', name: 'Finance & Payroll', description: 'Payroll operations, accounting, and FP&A' },
    { code: 'OPS', name: 'Global Operations', description: 'Workforce operations, facilities, and IT support' },
    { code: 'SALES', name: 'Enterprise Sales', description: 'Commercial growth and customer acquisition' },
    { code: 'CS', name: 'Customer Success', description: 'Implementation, support, and client retention' },
  ];

  const departments = [];
  for (const d of deptDefs) {
    const dept = await prisma.department.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: d.code } },
      update: {},
      create: { tenantId: tenant.id, ...d },
    });
    departments.push(dept);
  }

  const dept2 = await prisma.department.upsert({
    where: { tenantId_code: { tenantId: tenant2.id, code: 'ENG' } },
    update: {},
    create: { tenantId: tenant2.id, code: 'ENG', name: 'Globex Engineering' },
  });

  const desigDefs = [
    { code: 'VP', title: 'Vice President', grade: 'L8' },
    { code: 'DIR', title: 'Director', grade: 'L7' },
    { code: 'MGR', title: 'Engineering / Team Manager', grade: 'L6' },
    { code: 'STAFF', title: 'Staff Engineer', grade: 'L6' },
    { code: 'SR_SWE', title: 'Senior Software Engineer', grade: 'L5' },
    { code: 'SWE', title: 'Software Engineer', grade: 'L4' },
    { code: 'HR_BP', title: 'HR Business Partner', grade: 'L5' },
    { code: 'PAY_SPEC', title: 'Senior Payroll Specialist', grade: 'L5' },
    { code: 'ANALYST', title: 'Workforce Analyst', grade: 'L4' },
    { code: 'ASSOC', title: 'Operations Associate', grade: 'L3' },
  ];

  const designations = [];
  for (const d of desigDefs) {
    const desig = await prisma.designation.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: d.code } },
      update: {},
      create: { tenantId: tenant.id, ...d },
    });
    designations.push(desig);
  }

  const desig2 = await prisma.designation.upsert({
    where: { tenantId_code: { tenantId: tenant2.id, code: 'SWE' } },
    update: {},
    create: { tenantId: tenant2.id, code: 'SWE', title: 'Engineer', grade: 'L4' },
  });

  // 5. Shifts (Fixed, Flexible, Rotational, Overnight)
  const shiftDefs = [
    { code: 'DAY_FIXED', name: 'Standard Day Shift (09:00–17:30)', shiftType: ShiftType.FIXED, startTime: '09:00', endTime: '17:30', timezone: 'America/New_York', graceMinutes: 15, breakMinutes: 30, minWorkingMinutes: 480, overtimeAfterMins: 480 },
    { code: 'FLEX_CORE', name: 'Flexible Core Shift (10:00–18:30)', shiftType: ShiftType.FLEXIBLE, startTime: '10:00', endTime: '18:30', timezone: 'America/New_York', graceMinutes: 60, breakMinutes: 30, minWorkingMinutes: 480, overtimeAfterMins: 480 },
    { code: 'ROT_EVE', name: 'Rotational Evening Shift (14:00–22:30)', shiftType: ShiftType.ROTATIONAL, startTime: '14:00', endTime: '22:30', timezone: 'UTC', graceMinutes: 15, breakMinutes: 30, minWorkingMinutes: 480, overtimeAfterMins: 480 },
    { code: 'NIGHT_OPS', name: 'Overnight Support Shift (22:00–06:30)', shiftType: ShiftType.OVERNIGHT, startTime: '22:00', endTime: '06:30', timezone: 'UTC', graceMinutes: 15, breakMinutes: 30, minWorkingMinutes: 480, overtimeAfterMins: 480 },
  ];

  const shifts = [];
  for (const s of shiftDefs) {
    const shift = await prisma.shift.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: s.code } },
      update: {},
      create: { tenantId: tenant.id, ...s },
    });
    shifts.push(shift);
  }

  // 6. Demo Users (All 5 Roles) + Globex Isolation User
  const demoAccounts: Array<{
    email: string;
    role: RoleCode;
    firstName: string;
    lastName: string;
    code: string;
    deptIdx: number;
    desigIdx: number;
    salary: number;
  }> = [
    { email: 'admin@peoplecore.local', role: 'ADMIN', firstName: 'Elena', lastName: 'Vance', code: 'PC-0001', deptIdx: 2, desigIdx: 0, salary: 14500 },
    { email: 'hr@peoplecore.local', role: 'HR_OFFICER', firstName: 'Priya', lastName: 'Nair', code: 'PC-0002', deptIdx: 2, desigIdx: 6, salary: 9200 },
    { email: 'payroll@peoplecore.local', role: 'PAYROLL_SPECIALIST', firstName: 'Marcus', lastName: 'Chen', code: 'PC-0003', deptIdx: 3, desigIdx: 7, salary: 9600 },
    { email: 'manager@peoplecore.local', role: 'MANAGER', firstName: 'Aarav', lastName: 'Sharma', code: 'PC-0004', deptIdx: 0, desigIdx: 2, salary: 12400 },
    { email: 'employee@peoplecore.local', role: 'EMPLOYEE', firstName: 'Sophia', lastName: 'Bennett', code: 'PC-0005', deptIdx: 0, desigIdx: 4, salary: 8800 },
  ];

  const demoEmployees: Array<{ id: string; userId: string; role: RoleCode; code: string; departmentId: string }> = [];

  for (const acc of demoAccounts) {
    const user = await prisma.user.upsert({
      where: { tenantId_email: { tenantId: tenant.id, email: acc.email } },
      update: {},
      create: {
        tenantId: tenant.id,
        roleId: roleMap.get(acc.role)!,
        email: acc.email,
        passwordHash,
        firstName: acc.firstName,
        lastName: acc.lastName,
      },
    });

    const emp = await prisma.employee.upsert({
      where: { tenantId_employeeCode: { tenantId: tenant.id, employeeCode: acc.code } },
      update: {},
      create: {
        tenantId: tenant.id,
        userId: user.id,
        employeeCode: acc.code,
        firstName: acc.firstName,
        lastName: acc.lastName,
        email: acc.email,
        phone: '+1-555-010' + acc.code.slice(-1),
        timezone: 'America/New_York',
        departmentId: departments[acc.deptIdx].id,
        designationId: designations[acc.desigIdx].id,
        employmentType: EmploymentType.FULL_TIME,
        status: EmploymentStatus.ACTIVE,
        joiningDate: new Date('2024-03-01T00:00:00Z'),
        confirmationDate: new Date('2024-06-01T00:00:00Z'),
      },
    });

    demoEmployees.push({ id: emp.id, userId: user.id, role: acc.role, code: acc.code, departmentId: emp.departmentId });
  }

  // Assign Sophia (demo employee) to report to Aarav (demo manager), and managers to Elena (admin/VP)
  const adminEmp = demoEmployees.find((e) => e.role === 'ADMIN')!;
  const managerEmp = demoEmployees.find((e) => e.role === 'MANAGER')!;
  const employeeEmp = demoEmployees.find((e) => e.role === 'EMPLOYEE')!;

  await prisma.employee.update({ where: { id: managerEmp.id }, data: { managerId: adminEmp.id } });
  await prisma.employee.update({ where: { id: employeeEmp.id }, data: { managerId: managerEmp.id } });

  // Secondary tenant user + employee for cross-tenant isolation tests
  const globexUser = await prisma.user.upsert({
    where: { tenantId_email: { tenantId: tenant2.id, email: 'admin@globex.local' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      roleId: roleMap2.get('ADMIN')!,
      email: 'admin@globex.local',
      passwordHash,
      firstName: 'Hank',
      lastName: 'Scorpio',
    },
  });

  await prisma.employee.upsert({
    where: { tenantId_employeeCode: { tenantId: tenant2.id, employeeCode: 'GX-0001' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      userId: globexUser.id,
      employeeCode: 'GX-0001',
      firstName: 'Hank',
      lastName: 'Scorpio',
      email: 'admin@globex.local',
      departmentId: dept2.id,
      designationId: desig2.id,
      joiningDate: new Date('2025-01-15T00:00:00Z'),
    },
  });

  // 7. Generate 100 additional synthetic employees (Total = 105 in primary tenant)
  const existingCount = await prisma.employee.count({ where: { tenantId: tenant.id } });
  if (existingCount < 105) {
    // Create 6 department managers first
    const deptManagers: string[] = [managerEmp.id];
    for (let i = 6; i <= 105; i++) {
      const code = `PC-${String(i).padStart(4, '0')}`;
      const firstName = FIRST_NAMES[(i * 7) % FIRST_NAMES.length];
      const lastName = LAST_NAMES[(i * 11) % LAST_NAMES.length];
      const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}.${i}@peoplecore.local`;
      const deptIdx = i % departments.length;
      const isDeptMgr = i <= 11;
      const desigIdx = isDeptMgr ? 2 : 3 + (i % (designations.length - 3));
      const monthsAgo = Math.floor(rand() * 24) + 1;
      const joiningDate = new Date(Date.UTC(2026, 11 - monthsAgo, 1 + (i % 25)));

      let status: EmploymentStatus = EmploymentStatus.ACTIVE;
      let exitDate: Date | null = null;
      if (i > 97) {
        status = EmploymentStatus.RESIGNED;
        exitDate = new Date(Date.UTC(2026, 9 + (i % 2), 15));
      } else if (i > 90) {
        status = EmploymentStatus.PROBATION;
      } else if (i > 87) {
        status = EmploymentStatus.NOTICE_PERIOD;
      }

      const empType =
        i % 15 === 0
          ? EmploymentType.CONTRACT
          : i % 20 === 0
            ? EmploymentType.PART_TIME
            : i % 25 === 0
              ? EmploymentType.INTERN
              : EmploymentType.FULL_TIME;

      const assignedManagerId = isDeptMgr
        ? adminEmp.id
        : deptIdx === 0
          ? managerEmp.id
          : deptManagers[deptIdx % deptManagers.length];

      const emp = await prisma.employee.upsert({
        where: { tenantId_employeeCode: { tenantId: tenant.id, employeeCode: code } },
        update: {},
        create: {
          tenantId: tenant.id,
          employeeCode: code,
          firstName,
          lastName,
          email,
          phone: `+1-555-${String(1000 + i)}`,
          dateOfBirth: new Date(Date.UTC(1985 + (i % 15), i % 12, 1 + (i % 26))),
          timezone: deptIdx === 4 ? 'UTC' : 'America/New_York',
          departmentId: departments[deptIdx].id,
          designationId: designations[desigIdx].id,
          managerId: assignedManagerId,
          employmentType: empType,
          status,
          joiningDate,
          exitDate,
          exitReason: exitDate ? 'Career advancement' : null,
        },
      });

      if (isDeptMgr) {
        deptManagers.push(emp.id);
      }
    }
  }

  const allEmployees = await prisma.employee.findMany({
    where: { tenantId: tenant.id },
    orderBy: { employeeCode: 'asc' },
  });

  // 8. Assign Shifts & Salary Structures to all employees
  const salaryComps = [
    { code: 'BASIC', name: 'Basic Salary', componentType: 'EARNING', isTaxable: true, isPercentage: false, defaultValue: 5000 },
    { code: 'HRA', name: 'House Rent Allowance', componentType: 'EARNING', isTaxable: true, isPercentage: true, defaultValue: 30 },
    { code: 'SPECIAL', name: 'Special Allowance', componentType: 'EARNING', isTaxable: true, isPercentage: false, defaultValue: 1200 },
    { code: 'WELLNESS', name: 'Wellness Stipend', componentType: 'EARNING', isTaxable: false, isPercentage: false, defaultValue: 250 },
    { code: 'HEALTH_INS', name: 'Health Insurance Premium', componentType: 'DEDUCTION', isTaxable: false, isPercentage: false, defaultValue: 180 },
    { code: 'INCOME_TAX', name: 'Configurable Income Tax', componentType: 'TAX', isTaxable: false, isPercentage: true, defaultValue: 15 },
  ];

  for (const sc of salaryComps) {
    await prisma.salaryComponent.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: sc.code } },
      update: {},
      create: { tenantId: tenant.id, ...sc },
    });
  }

  const existingStructures = await prisma.employeeSalaryStructure.count({ where: { tenantId: tenant.id } });
  if (existingStructures === 0) {
    for (let idx = 0; idx < allEmployees.length; idx++) {
      const emp = allEmployees[idx];
      const shift = shifts[idx % shifts.length];
      await prisma.shiftAssignment.create({
        data: {
          tenantId: tenant.id,
          employeeId: emp.id,
          shiftId: shift.id,
          effectiveFrom: emp.joiningDate,
        },
      });

      const base = 4200 + ((idx * 370) % 7500);
      const hra = Math.round(base * 0.3);
      const special = Math.round(base * 0.15);
      await prisma.employeeSalaryStructure.create({
        data: {
          tenantId: tenant.id,
          employeeId: emp.id,
          effectiveFrom: emp.joiningDate,
          currency: 'USD',
          basicSalary: base,
          hra,
          specialAllowance: special,
          otherAllowancesJson: [{ name: 'Wellness Stipend', amount: '250.00' }],
          overtimeHourlyRate: Number((base / 160 * 1.5).toFixed(2)),
          taxRatePercent: base > 8000 ? 20 : 15,
          otherDeductionsJson: [{ name: 'Health Insurance', amount: '180.00' }],
          isActive: true,
        },
      });
    }
  }

  // 9. Holidays (2026)
  const holidays2026 = [
    { name: 'New Year Day', date: new Date('2026-01-01T00:00:00Z') },
    { name: 'Memorial Day', date: new Date('2026-05-25T00:00:00Z') },
    { name: 'Independence Day', date: new Date('2026-07-04T00:00:00Z') },
    { name: 'Labor Day', date: new Date('2026-09-07T00:00:00Z') },
    { name: 'Thanksgiving Day', date: new Date('2026-11-26T00:00:00Z') },
    { name: 'Christmas Day', date: new Date('2026-12-25T00:00:00Z') },
  ];
  for (const h of holidays2026) {
    await prisma.holiday.upsert({
      where: { tenantId_date_name: { tenantId: tenant.id, date: h.date, name: h.name } },
      update: {},
      create: { tenantId: tenant.id, ...h },
    });
  }

  // 10. Leave Types, Policies, Balances, and Sample Leave Requests
  const leaveTypeDefs = [
    { code: 'ANNUAL', name: 'Annual Leave', isPaid: true, maxDaysPerYear: 20, carryForwardLimit: 5, encashmentAllowed: true, minNoticeDays: 3 },
    { code: 'SICK', name: 'Sick Leave', isPaid: true, maxDaysPerYear: 12, carryForwardLimit: 0, encashmentAllowed: false, minNoticeDays: 0 },
    { code: 'CASUAL', name: 'Casual Leave', isPaid: true, maxDaysPerYear: 8, carryForwardLimit: 0, encashmentAllowed: false, minNoticeDays: 1 },
    { code: 'UNPAID', name: 'Unpaid Leave', isPaid: false, maxDaysPerYear: 30, carryForwardLimit: 0, encashmentAllowed: false, minNoticeDays: 1 },
  ];

  const leaveTypes = [];
  for (const lt of leaveTypeDefs) {
    const rec = await prisma.leaveType.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: lt.code } },
      update: {},
      create: { tenantId: tenant.id, ...lt },
    });
    leaveTypes.push(rec);
  }

  const existingPolicies = await prisma.leavePolicy.count({ where: { tenantId: tenant.id } });
  if (existingPolicies === 0) {
    for (const lt of leaveTypes) {
      await prisma.leavePolicy.create({
        data: {
          tenantId: tenant.id,
          leaveTypeId: lt.id,
          name: `${lt.name} Standard Policy`,
          accrualFrequency: 'ANNUAL',
          accrualAmount: lt.maxDaysPerYear,
          probationEligible: lt.code === 'SICK' || lt.code === 'UNPAID',
          approvalChain: ['MANAGER', 'HR_OFFICER'],
          maxConsecutiveDays: lt.code === 'ANNUAL' ? 15 : 5,
          allowHalfDay: true,
        },
      });
    }
  }

  const existingBalances = await prisma.leaveBalance.count({ where: { tenantId: tenant.id, year: 2026 } });
  if (existingBalances === 0) {
    const balanceRows = [];
    for (let i = 0; i < allEmployees.length; i++) {
      const emp = allEmployees[i];
      for (const lt of leaveTypes) {
        const used = lt.code === 'ANNUAL' ? (i % 6) : lt.code === 'SICK' ? (i % 3) : 0;
        balanceRows.push({
          tenantId: tenant.id,
          employeeId: emp.id,
          leaveTypeId: lt.id,
          year: 2026,
          allocatedDays: lt.maxDaysPerYear,
          carriedForward: lt.code === 'ANNUAL' ? (i % 3) : 0,
          usedDays: used,
          pendingDays: 0,
        });
      }
    }
    await prisma.leaveBalance.createMany({ data: balanceRows, skipDuplicates: true });
  }

  // Seed realistic leave requests (including pending requests in Engineering for the Agentic Workflow demo!)
  const existingLeaveReqs = await prisma.leaveRequest.count({ where: { tenantId: tenant.id } });
  if (existingLeaveReqs === 0) {
    const annualLt = leaveTypes.find((l) => l.code === 'ANNUAL')!;
    const sickLt = leaveTypes.find((l) => l.code === 'SICK')!;
    const engEmployees = allEmployees.filter((e) => e.departmentId === departments[0].id && e.status === 'ACTIVE');

    // Create 4 overlapping/clustered pending leave requests in Engineering for Dec 21-24, 2026 so the agent detects staffing impact!
    for (let i = 0; i < Math.min(4, engEmployees.length); i++) {
      const emp = engEmployees[i];
      await prisma.leaveRequest.create({
        data: {
          tenantId: tenant.id,
          employeeId: emp.id,
          leaveTypeId: i % 2 === 0 ? annualLt.id : sickLt.id,
          startDate: new Date('2026-12-21T00:00:00Z'),
          endDate: new Date('2026-12-23T00:00:00Z'),
          totalDays: 3,
          reason: i === 0 ? 'Year-end family travel' : i === 1 ? 'Scheduled medical checkup' : 'Holiday break',
          status: LeaveRequestStatus.PENDING,
          idempotencyKey: `seed-leave-eng-${i}`,
        },
      });
      await prisma.leaveBalance.updateMany({
        where: { tenantId: tenant.id, employeeId: emp.id, leaveTypeId: i % 2 === 0 ? annualLt.id : sickLt.id, year: 2026 },
        data: { pendingDays: { increment: 3 } },
      });
    }

    // Create 12 historical approved leave requests
    for (let i = 0; i < 12; i++) {
      const emp = allEmployees[(i * 5) % allEmployees.length];
      await prisma.leaveRequest.create({
        data: {
          tenantId: tenant.id,
          employeeId: emp.id,
          leaveTypeId: annualLt.id,
          startDate: new Date(Date.UTC(2026, 9, 5 + (i % 15))),
          endDate: new Date(Date.UTC(2026, 9, 6 + (i % 15))),
          totalDays: 2,
          reason: 'Personal time off',
          status: LeaveRequestStatus.APPROVED,
          idempotencyKey: `seed-leave-hist-${i}`,
        },
      });
    }
  }

  // 11. Attendance Records (last 14 weekdays for active employees)
  const existingAtt = await prisma.attendanceRecord.count({ where: { tenantId: tenant.id } });
  if (existingAtt === 0) {
    const attRows = [];
    const activeEmps = allEmployees.filter((e) => e.status === 'ACTIVE' || e.status === 'PROBATION').slice(0, 60);
    for (let dayOffset = 1; dayOffset <= 14; dayOffset++) {
      const d = new Date(Date.UTC(2026, 11, 15 - dayOffset));
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      for (let i = 0; i < activeEmps.length; i++) {
        const emp = activeEmps[i];
        const isAbsent = (i + dayOffset) % 23 === 0;
        const lateMins = !isAbsent && (i + dayOffset) % 9 === 0 ? 22 : 0;
        const otMins = !isAbsent && (i + dayOffset) % 7 === 0 ? 60 : 0;
        const checkIn = isAbsent ? null : new Date(d.getTime() + (9 * 60 + lateMins) * 60000);
        const checkOut = isAbsent ? null : new Date(d.getTime() + (17 * 60 + 30 + otMins) * 60000);
        attRows.push({
          tenantId: tenant.id,
          employeeId: emp.id,
          workDate: d,
          checkInAt: checkIn,
          checkOutAt: checkOut,
          breakMinutes: isAbsent ? 0 : 30,
          workingMinutes: isAbsent ? 0 : 480 + otMins - lateMins,
          overtimeMinutes: otMins,
          lateMinutes: lateMins,
          status: isAbsent ? 'ABSENT' : 'PRESENT',
        });
      }
    }
    await prisma.attendanceRecord.createMany({ data: attRows, skipDuplicates: true });
  }

  // 12. Payroll Periods (2026-10 Closed & Finalized, 2026-11 Open)
  const octPeriod = await prisma.payrollPeriod.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: '2026-10' } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: '2026-10',
      name: 'October 2026',
      startDate: new Date('2026-10-01T00:00:00Z'),
      endDate: new Date('2026-10-31T00:00:00Z'),
      workingDays: 22,
      status: 'CLOSED',
    },
  });

  await prisma.payrollPeriod.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: '2026-11' } },
    update: {},
    create: {
      tenantId: tenant.id,
      code: '2026-11',
      name: 'November 2026',
      startDate: new Date('2026-11-01T00:00:00Z'),
      endDate: new Date('2026-11-30T00:00:00Z'),
      workingDays: 21,
      status: 'OPEN',
    },
  });

  // Seed finalized October 2026 Payroll Run + Payslips for demo accounts and first 25 employees
  const existingRun = await prisma.payrollRun.findUnique({
    where: { tenantId_payrollPeriodId: { tenantId: tenant.id, payrollPeriodId: octPeriod.id } },
  });

  if (!existingRun) {
    const payrollUser = await prisma.user.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email: 'payroll@peoplecore.local' } },
    });
    const structures = await prisma.employeeSalaryStructure.findMany({
      where: { tenantId: tenant.id, isActive: true },
      include: { employee: true },
      take: 30,
    });

    let totalGross = 0;
    let totalDed = 0;
    let totalNet = 0;

    const run = await prisma.payrollRun.create({
      data: {
        tenantId: tenant.id,
        payrollPeriodId: octPeriod.id,
        idempotencyKey: 'seed-payroll-2026-10',
        status: PayrollRunStatus.FINALIZED,
        totalEmployees: structures.length,
        initiatedById: payrollUser!.id,
        approvedById: payrollUser!.id,
        approvedAt: new Date('2026-10-30T15:00:00Z'),
        finalizedAt: new Date('2026-10-31T10:00:00Z'),
      },
    });

    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      const basic = Number(s.basicSalary);
      const hra = Number(s.hra);
      const special = Number(s.specialAllowance);
      const otherAllow = 250;
      const gross = basic + hra + special + otherAllow;
      const tax = Number(((gross * Number(s.taxRatePercent)) / 100).toFixed(2));
      const otherDed = 180;
      const ded = tax + otherDed;
      const net = Number((gross - ded).toFixed(2));

      totalGross += gross;
      totalDed += ded;
      totalNet += net;

      await prisma.payrollRunItem.create({
        data: {
          tenantId: tenant.id,
          payrollRunId: run.id,
          payrollPeriodId: octPeriod.id,
          employeeId: s.employeeId,
          workingDays: 22,
          presentDays: 22,
          unpaidLeaveDays: 0,
          overtimeHours: 0,
          basicSalary: basic,
          hra,
          specialAllowance: special,
          otherAllowancesTotal: otherAllow,
          bonuses: 0,
          overtimePay: 0,
          grossSalary: gross,
          unpaidLeaveDeduction: 0,
          taxDeduction: tax,
          otherDeductionsTotal: otherDed,
          totalDeductions: ded,
          netSalary: net,
          breakdownJson: {
            currency: 'USD',
            roundingRule: 'ROUND_HALF_UP (2 decimal places)',
            earnings: { basic, hra, special, wellnessStipend: otherAllow },
            deductions: { tax, healthInsurance: otherDed },
          },
        },
      });

      await prisma.payslip.create({
        data: {
          tenantId: tenant.id,
          payrollRunId: run.id,
          payrollPeriodId: octPeriod.id,
          employeeId: s.employeeId,
          payslipNumber: `PS-202610-${s.employee.employeeCode}`,
          grossSalary: gross,
          totalDeductions: ded,
          netSalary: net,
          currency: 'USD',
          payloadJson: {
            period: 'October 2026',
            employeeCode: s.employee.employeeCode,
            employeeName: `${s.employee.firstName} ${s.employee.lastName}`,
            earnings: { basic, hra, special, wellnessStipend: otherAllow },
            deductions: { tax, healthInsurance: otherDed },
            gross,
            totalDeductions: ded,
            net,
          },
        },
      });
    }

    await prisma.payrollRun.update({
      where: { id: run.id },
      data: {
        totalGross: Number(totalGross.toFixed(2)),
        totalDeductions: Number(totalDed.toFixed(2)),
        totalNet: Number(totalNet.toFixed(2)),
      },
    });
  }

  // 13. Onboarding Template & Sample Instance
  const existingTemplates = await prisma.onboardingTemplate.count({ where: { tenantId: tenant.id } });
  if (existingTemplates === 0) {
    const tmpl = await prisma.onboardingTemplate.create({
      data: {
        tenantId: tenant.id,
        name: 'Standard Enterprise Employee Onboarding',
        description: '30-day onboarding checklist covering IT, HR documents, and team orientation',
        tasksJson: [
          { title: 'Sign Employment Agreement & NDA', category: 'HR', dueOffsetDays: 1, ownerRole: 'EMPLOYEE' },
          { title: 'Upload Government ID & Tax Forms', category: 'COMPLIANCE', dueOffsetDays: 3, ownerRole: 'EMPLOYEE' },
          { title: 'Provision Laptop, SSO & Security Keys', category: 'IT', dueOffsetDays: 2, ownerRole: 'ADMIN' },
          { title: 'Complete Security & HR Policy Orientation', category: 'TRAINING', dueOffsetDays: 7, ownerRole: 'HR_OFFICER' },
          { title: '30-Day Manager Check-in & Goal Alignment', category: 'MANAGER', dueOffsetDays: 30, ownerRole: 'MANAGER' },
        ],
      },
    });

    const probationEmps = allEmployees.filter((e) => e.status === 'PROBATION').slice(0, 3);
    for (const emp of probationEmps) {
      await prisma.onboardingInstance.create({
        data: {
          tenantId: tenant.id,
          employeeId: emp.id,
          templateId: tmpl.id,
          workflowType: 'ONBOARDING',
          status: 'IN_PROGRESS',
          tasks: {
            create: [
              { title: 'Sign Employment Agreement & NDA', category: 'HR', ownerRole: 'EMPLOYEE', status: 'COMPLETED', completedAt: new Date() },
              { title: 'Upload Government ID & Tax Forms', category: 'COMPLIANCE', ownerRole: 'EMPLOYEE', status: 'IN_PROGRESS' },
              { title: 'Provision Laptop, SSO & Security Keys', category: 'IT', ownerRole: 'ADMIN', status: 'COMPLETED', completedAt: new Date() },
              { title: 'Complete Security & HR Policy Orientation', category: 'TRAINING', ownerRole: 'HR_OFFICER', status: 'PENDING' },
            ],
          },
        },
      });
    }
  }

  // 14. Performance Cycle, Goals & Reviews
  const existingCycles = await prisma.performanceCycle.count({ where: { tenantId: tenant.id } });
  if (existingCycles === 0) {
    const cycle = await prisma.performanceCycle.create({
      data: {
        tenantId: tenant.id,
        name: 'H2 2026 Performance Review Cycle',
        startDate: new Date('2026-07-01T00:00:00Z'),
        endDate: new Date('2026-12-31T00:00:00Z'),
        status: 'ACTIVE',
      },
    });

    await prisma.performanceGoal.createMany({
      data: [
        { tenantId: tenant.id, cycleId: cycle.id, employeeId: employeeEmp.id, title: 'Deliver PeopleCore Payroll API v2', kpiMetric: '99.95% uptime & 0 Decimal discrepancies', weight: 40, progress: 85, status: 'IN_PROGRESS' },
        { tenantId: tenant.id, cycleId: cycle.id, employeeId: employeeEmp.id, title: 'Reduce Attendance Query Latency', kpiMetric: 'P95 < 120ms', weight: 30, progress: 100, status: 'COMPLETED' },
        { tenantId: tenant.id, cycleId: cycle.id, employeeId: employeeEmp.id, title: 'Mentor 2 Junior Engineers', kpiMetric: 'Bi-weekly pairing & PR reviews', weight: 30, progress: 70, status: 'IN_PROGRESS' },
      ],
    });

    await prisma.performanceReview.create({
      data: {
        tenantId: tenant.id,
        cycleId: cycle.id,
        employeeId: employeeEmp.id,
        reviewerId: managerEmp.id,
        status: 'MANAGER_REVIEW',
        selfAssessment: 'Delivered core attendance and payroll integration milestones ahead of schedule with strong test coverage.',
        selfRating: 4.5,
        submittedAt: new Date('2026-12-10T10:00:00Z'),
      },
    });
  }

  // 15. AI Knowledge Base Documents (Role-scoped & Tenant-isolated for RAG)
  const knowledgeDocs = [
    {
      sourceRef: 'policy://leave-handbook-2026',
      title: 'PeopleCore Leave & Holiday Policy Handbook (2026)',
      category: 'POLICY',
      allowedRoles: ['EMPLOYEE', 'MANAGER', 'HR_OFFICER', 'PAYROLL_SPECIALIST', 'ADMIN'],
      content:
        'Annual Leave Entitlement: Full-time employees accrue 20 days of paid Annual Leave per calendar year, with up to 5 unused days eligible for carry-forward into the next year. Sick Leave provides 12 paid days per year and does not carry forward. Casual Leave provides 8 paid days per year. Unpaid Leave may be granted up to 30 days with HR approval and results in a pro-rated daily salary deduction calculated as (Basic + HRA + Special Allowance) / Working Days. Half-day leaves are supported for first-half or second-half sessions. All leave requests follow a two-step approval workflow: Reporting Manager first, followed by HR Officer final approval for leaves exceeding 3 consecutive days. Overlapping leave requests for the same employee are automatically blocked by transactional validation.',
    },
    {
      sourceRef: 'policy://attendance-shifts-2026',
      title: 'Attendance, Shifts & Overtime Guidelines',
      category: 'HANDBOOK',
      allowedRoles: ['EMPLOYEE', 'MANAGER', 'HR_OFFICER', 'PAYROLL_SPECIALIST', 'ADMIN'],
      content:
        'PeopleCore supports four shift models: Fixed Day (09:00-17:30, 15-minute grace period), Flexible Core (10:00-18:30, 60-minute grace period), Rotational Evening (14:00-22:30 UTC), and Overnight Support (22:00-06:30 UTC). All attendance punch timestamps are stored in UTC and evaluated against the employee shift timezone. Working hours exceeding 8 hours (480 minutes) net of breaks qualify as overtime. Missing punches must be corrected via an Attendance Correction request approved by a Manager or HR Officer.',
    },
    {
      sourceRef: 'policy://onboarding-guide-2026',
      title: 'Employee Onboarding & Probation Confirmation Guide',
      category: 'ONBOARDING',
      allowedRoles: ['EMPLOYEE', 'MANAGER', 'HR_OFFICER', 'ADMIN'],
      content:
        'New hires undergo a 90-day probation period. During the first week, employees must sign the Employment Agreement, upload government ID and tax forms to the Document Center, and complete security orientation. Employees on probation are eligible for Sick Leave and Unpaid Leave immediately; Annual Leave unlocks upon confirmation.',
    },
    {
      sourceRef: 'policy://payroll-operations-restricted',
      title: 'Payroll Processing, Rounding & Idempotency Standard Operating Procedure',
      category: 'PAYROLL_GUIDE',
      allowedRoles: ['PAYROLL_SPECIALIST', 'ADMIN'],
      content:
        'CONFIDENTIAL PAYROLL SOP: All payroll calculations are executed by the FastAPI Decimal Payroll Engine using ROUND_HALF_UP to 2 decimal places. Floating-point arithmetic is strictly prohibited. Each payroll period allows exactly one authoritative payroll run enforced by a unique (tenant_id, payroll_period_id) database constraint and idempotency keys. Once a payroll run reaches FINALIZED status, it is immutable; any retroactive correction must be recorded as a traceable PayrollAdjustment record. Managers and standard employees are strictly prohibited from accessing peer salary structures or payroll run totals.',
    },
    {
      sourceRef: 'policy://executive-comp-admin-only',
      title: 'Executive Compensation & Bonus Bands (Admin Restricted)',
      category: 'PAYROLL_GUIDE',
      allowedRoles: ['ADMIN'],
      content:
        'STRICTLY CONFIDENTIAL ADMIN ONLY: L7 Director target bonus is 20% of annual base salary; L8 Vice President target bonus is 30% of annual base salary plus equity refreshers. This document must never be disclosed to non-ADMIN roles.',
    },
  ];

  for (const doc of knowledgeDocs) {
    const contentHash = crypto.createHash('sha256').update(doc.content).digest('hex');
    const savedDoc = await prisma.aiDocument.upsert({
      where: { tenantId_sourceRef: { tenantId: tenant.id, sourceRef: doc.sourceRef } },
      update: { title: doc.title, content: doc.content, contentHash, allowedRoles: doc.allowedRoles },
      create: {
        tenantId: tenant.id,
        title: doc.title,
        category: doc.category,
        sourceRef: doc.sourceRef,
        content: doc.content,
        contentHash,
        allowedRoles: doc.allowedRoles,
      },
    });

    // Split into overlapping sentence chunks
    const sentences = doc.content.split(/(?<=\.)\s+/).filter(Boolean);
    const chunks: string[] = [];
    for (let i = 0; i < sentences.length; i += 2) {
      chunks.push(sentences.slice(i, i + 3).join(' '));
    }

    await prisma.aiChunk.deleteMany({ where: { documentId: savedDoc.id } });
    for (let idx = 0; idx < chunks.length; idx++) {
      await prisma.aiChunk.create({
        data: {
          tenantId: tenant.id,
          documentId: savedDoc.id,
          chunkIndex: idx,
          content: chunks[idx],
          tokenCount: Math.ceil(chunks[idx].split(/\s+/).length * 1.3),
          embedding: computeDeterministicEmbedding(chunks[idx]),
          allowedRoles: doc.allowedRoles,
          metadataJson: { title: doc.title, sourceRef: doc.sourceRef, category: doc.category },
        },
      });
    }
  }

  // Secondary tenant secret document (for cross-tenant RAG isolation verification)
  const globexDoc = await prisma.aiDocument.upsert({
    where: { tenantId_sourceRef: { tenantId: tenant2.id, sourceRef: 'policy://globex-secret' } },
    update: {},
    create: {
      tenantId: tenant2.id,
      title: 'Globex Secret Compensation Formula',
      category: 'POLICY',
      sourceRef: 'policy://globex-secret',
      content: 'GLOBEX-CONFIDENTIAL-TOKEN-9942: Globex employees receive 45 days of annual leave.',
      contentHash: crypto.createHash('sha256').update('globex-secret').digest('hex'),
      allowedRoles: ['EMPLOYEE', 'MANAGER', 'HR_OFFICER', 'PAYROLL_SPECIALIST', 'ADMIN'],
    },
  });
  await prisma.aiChunk.deleteMany({ where: { documentId: globexDoc.id } });
  await prisma.aiChunk.create({
    data: {
      tenantId: tenant2.id,
      documentId: globexDoc.id,
      chunkIndex: 0,
      content: globexDoc.content,
      tokenCount: 15,
      embedding: computeDeterministicEmbedding(globexDoc.content),
      allowedRoles: globexDoc.allowedRoles,
      metadataJson: { title: globexDoc.title, sourceRef: globexDoc.sourceRef },
    },
  });

  // 16. Feature Flags
  const flags = [
    { key: 'ai_assistant', enabled: true, description: 'Enable PeopleCore RAG AI Assistant' },
    { key: 'agent_workflow', enabled: true, description: 'Enable Stateful HR Leave & Workforce Agent' },
    { key: 'payroll_export', enabled: true, description: 'Enable synthetic payroll/bank CSV & JSON export' },
    { key: 'incident_simulation', enabled: true, description: 'Enable controlled incident response simulation endpoints' },
  ];
  for (const f of flags) {
    await prisma.featureFlag.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key: f.key } },
      update: {},
      create: { tenantId: tenant.id, ...f },
    });
  }

  console.log(`Seed complete! Primary tenant (${tenant.code}) has ${allEmployees.length} synthetic employees and 5 demo role accounts.`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

import { test, expect } from '@playwright/test';

test.describe('PeopleCore Enterprise HRMS End-to-End Journeys', () => {
  test('Employee login, dashboard, attendance, leaves, payslips, restricted payroll, and AI assistant with history', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /employee@peoplecore\.local/i }).click();
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page.getByText(/Welcome back/i)).toBeVisible();

    await page.goto('/attendance');
    await expect(page.getByText('Attendance & Shift Management')).toBeVisible();

    await page.goto('/leaves');
    await expect(page.getByText('Leave Management & Approvals')).toBeVisible();

    await page.goto('/payslips');
    await expect(page.getByText('Payslips & Salary Breakdown')).toBeVisible();

    // Employee must see restricted payroll notice
    await page.goto('/payroll');
    await expect(page.getByText('Restricted Payroll Access')).toBeVisible();

    // AI Assistant query + conversation history sidebar (F-04)
    await page.goto('/assistant');
    await expect(page.getByRole('button', { name: /\+ New Chat/i })).toBeVisible();
    await page.fill('input[placeholder="Ask PeopleCore Assistant..."]', 'Annual leave carry-forward policy?');
    await page.getByRole('button', { name: /Send/i }).click();
    await expect(page.getByText(/Grounded Sources/i)).toBeVisible();
  });

  test('Admin login, employees, payroll, admin monitoring, and stateful agent HITL gate', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /admin@peoplecore\.local/i }).click();
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page.getByText(/Welcome back/i)).toBeVisible();

    await page.goto('/employees');
    await expect(page.getByRole('heading', { name: 'Employee Directory' })).toBeVisible();

    await page.goto('/payroll');
    await expect(page.getByText(/Payroll/i).first()).toBeVisible();

    await page.goto('/admin');
    await expect(page.getByText(/System Administration/i).first()).toBeVisible();

    await page.goto('/assistant');
    await page.getByRole('button', { name: /Stateful Leave Agent/i }).click();
    await page.getByRole('button', { name: /Analyze Department Leave Impact/i }).click();
    await expect(page.getByText(/Human-in-the-Loop Gate/i)).toBeVisible();
  });
});

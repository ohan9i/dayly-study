import { expect, test } from '@playwright/test';
import { mockCloud, signIn, OWN_SPACE, SHARED_SPACE } from './cloud-fixture';

test('two people fill a season, the counts line up and the table survives a reload', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  await page.goto('/#planner');
  await signIn(page);
  await page.getByRole('button', { name: '커리큘럼', exact: true }).click();
  await expect(page.getByRole('heading', { name: '커리큘럼', level: 1 })).toBeVisible();
  expect(new URL(page.url()).search).toContain('view=curriculum');

  await page.getByRole('button', { name: '찌 영어: 비어 있음' }).click();
  await page.getByLabel('찌 영어 강의').fill('션티 키세이브');
  await page.getByLabel('찌 영어 총 강 수').fill('22');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '찌 영어: 션티 키세이브, 총 22강' })).toBeVisible();

  // Shift+Enter starts a new line; Enter alone saves.
  await page.getByRole('button', { name: '옹 문학: 비어 있음' }).click();
  const course = page.getByLabel('옹 문학 강의');
  await course.pressSequentially('한병훈 퀀텀점프');
  await course.press('Shift+Enter');
  await course.pressSequentially('기출 같이');
  await course.press('Enter');
  const written = page.getByRole('button', { name: /^옹 문학: 한병훈 퀀텀점프\s+기출 같이$/ });
  await expect(written).toBeVisible();
  await expect(written.locator('.curriculum-course')).toHaveText('한병훈 퀀텀점프\n기출 같이', {
    useInnerText: true,
  });

  // A click elsewhere keeps what was typed.
  await page.getByRole('button', { name: '찌 대수: 비어 있음' }).click();
  await page.getByLabel('찌 대수 강의').fill('오르새 시즌1');
  await page.getByRole('heading', { name: '커리큘럼', level: 1 }).click();
  await expect(page.getByRole('button', { name: '찌 대수: 오르새 시즌1' })).toBeVisible();

  await page.getByRole('button', { name: '옹 이름 바꾸기' }).click();
  await page.getByLabel('이름', { exact: true }).fill('은');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('columnheader', { name: '은 이름 바꾸기' })).toBeVisible();

  await page.getByRole('button', { name: '시즌2', exact: true }).click();
  await expect(page.getByRole('button', { name: '찌 영어: 비어 있음' })).toBeVisible();
  await page.getByRole('button', { name: '시즌1', exact: true }).click();
  await expect(page.getByRole('button', { name: '찌 영어: 션티 키세이브, 총 22강' })).toBeVisible();

  expect(cloud.curriculum()).toEqual({
    cells: [
      {
        workspace_id: OWN_SPACE,
        season: 1,
        subject: '영어',
        slot: 0,
        course: '션티 키세이브',
        lectures: 22,
      },
      {
        workspace_id: OWN_SPACE,
        season: 1,
        subject: '문학',
        slot: 1,
        course: '한병훈 퀀텀점프\n기출 같이',
        lectures: null,
      },
      {
        workspace_id: OWN_SPACE,
        season: 1,
        subject: '대수',
        slot: 0,
        course: '오르새 시즌1',
        lectures: null,
      },
    ],
    people: [{ workspace_id: OWN_SPACE, slot: 1, name: '은' }],
  });

  // The other person's change appears when this tab comes back.
  cloud.externalCurriculum({
    workspace_id: OWN_SPACE,
    season: 1,
    subject: '통합사회',
    slot: 1,
    course: '임정환 림잇',
    lectures: 30,
  });
  await page.reload();
  await expect(
    page.getByRole('button', { name: '은 통합사회: 임정환 림잇, 총 30강' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '찌 영어: 션티 키세이브, 총 22강' })).toBeVisible();
});

test('before the database is ready the table says so and stays read-only', async ({ page }) => {
  await mockCloud(page, { noCurriculum: true });
  await page.goto('/#planner');
  await signIn(page);
  await page.getByRole('button', { name: '커리큘럼', exact: true }).click();
  await expect(
    page.getByText('커리큘럼을 저장할 서버 준비가 아직이에요.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '찌 영어: 비어 있음' })).toBeDisabled();
});

test('on a phone one person shows at a time', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCloud(page);
  await page.goto('/?view=curriculum');
  const group = page.getByRole('group', { name: '사람' });
  await expect(group).toBeVisible();
  await expect(page.getByRole('button', { name: '찌 영어: 비어 있음' })).toBeVisible();
  await expect(page.getByRole('button', { name: '옹 영어: 비어 있음' })).toBeHidden();
  await group.getByRole('button', { name: '옹' }).click();
  await expect(page.getByRole('button', { name: '옹 영어: 비어 있음' })).toBeVisible();
  await expect(page.getByRole('button', { name: '찌 영어: 비어 있음' })).toBeHidden();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test('both people see the shared space’s table whichever space is open', async ({ page }) => {
  const cloud = await mockCloud(page, { approved: true });
  cloud.externalCurriculum({
    workspace_id: SHARED_SPACE,
    season: 1,
    subject: '영어',
    slot: 1,
    course: '이명학 신텍스',
    lectures: 40,
  });
  await page.goto('/#planner');
  await signIn(page);
  await page.getByRole('button', { name: '커리큘럼', exact: true }).click();
  await expect(page.getByRole('button', { name: '옹 영어: 이명학 신텍스, 총 40강' })).toBeVisible();
  await page.getByRole('button', { name: '찌 영어: 비어 있음' }).click();
  await page.getByLabel('찌 영어 강의').fill('션티 키세이브');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '찌 영어: 션티 키세이브' })).toBeVisible();
  expect(cloud.curriculum().cells.map((c) => c.workspace_id)).toEqual([SHARED_SPACE, SHARED_SPACE]);
});

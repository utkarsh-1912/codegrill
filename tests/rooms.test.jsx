import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StudyRooms } from '../src/StudyRooms.jsx';

const CATEGORIES = [{ id: 'arrays-hashing', labels: { en: 'Arrays & Hashing' } }, { id: 'graphs', labels: { en: 'Graphs' } }];
const PROBLEMS = [
  { slug: 'two-sum', leetcode_id: 1, display_id: '#1', category_id: 'arrays-hashing', difficulty: 'Easy', translations: { en: { title: 'Two Sum' } },
    optimal_approach: 'One-pass hash map', time_complexity: 'O(n)', space_complexity: 'O(n)', solutions: { python: 'https://github.com/o/r/blob/x/p.py' }, resources: {} },
  { slug: 'number-of-islands', leetcode_id: 200, display_id: '#200', category_id: 'graphs', difficulty: 'Medium', translations: { en: { title: 'Number of Islands' } }, solutions: {}, resources: {} },
  { slug: 'word-ladder', leetcode_id: 127, display_id: '#127', category_id: 'graphs', difficulty: 'Hard', translations: { en: { title: 'Word Ladder' } }, solutions: {}, resources: {} },
];

const renderRooms = (props = {}) => render(
  <StudyRooms title="Study rooms" locale="en" problems={PROBLEMS} categories={CATEGORIES} languages={{ python: 'Python' }} onNavigate={vi.fn()} {...props} />,
);

beforeEach(() => {
  localStorage.clear();
  window.scrollTo = vi.fn();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
});
afterEach(() => vi.useRealTimers());

describe('Study rooms lobby', () => {
  it('searches and filters problems, and creates a room with the pick', () => {
    const onNavigate = vi.fn();
    renderRooms({ onNavigate });
    fireEvent.change(screen.getByLabelText('Search problems'), { target: { value: 'island' } });
    const list = screen.getByRole('listbox', { name: 'Problems' });
    expect(within(list).queryByText('Two Sum')).toBeNull();
    fireEvent.click(within(list).getByText('Number of Islands'));
    expect(screen.getByText(/Selected:/)).toHaveTextContent('#200 Number of Islands');

    fireEvent.change(screen.getByLabelText('Search problems'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hard' }));
    expect(within(list).getByText('Word Ladder')).toBeInTheDocument();
    expect(within(list).queryByText('Two Sum')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Interviewer' }));
    fireEvent.click(screen.getByRole('button', { name: /Create a room/ }));
    const path = onNavigate.mock.calls[0][0];
    expect(path).toMatch(/^\/rooms\?room=[a-z0-9]{8}&mode=dsa&problem=number-of-islands$/);
    const roomId = new URLSearchParams(path.split('?')[1]).get('room');
    const saved = JSON.parse(localStorage.getItem(`codegrill:room-state:${roomId}`));
    expect(saved.problemSlug).toBe('number-of-islands');
    expect(saved.notes).toContain('Number of Islands');
    expect(JSON.parse(localStorage.getItem('codegrill:room-profile:v1')).role).toBe('interviewer');
  });

  it('gives non-DSA formats a prompt, or your own', () => {
    const onNavigate = vi.fn();
    renderRooms({ onNavigate });
    fireEvent.click(screen.getByRole('radio', { name: /System Design/ }));
    expect(screen.getByRole('radio', { name: /URL Shortener/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(screen.getByLabelText('Or your own prompt'), { target: { value: 'Design a parking garage app' } });
    fireEvent.click(screen.getByRole('button', { name: /Create a room/ }));
    const roomId = new URLSearchParams(onNavigate.mock.calls[0][0].split('?')[1]).get('room');
    expect(JSON.parse(localStorage.getItem(`codegrill:room-state:${roomId}`)).promptTitle).toBe('Design a parking garage app');
  });

  it('joins by room id or link, and refuses anything else', () => {
    const onNavigate = vi.fn();
    renderRooms({ onNavigate });
    const input = screen.getByLabelText('Room ID or editor link');
    fireEvent.change(input, { target: { value: 'not a room !' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'https://codegrill.app/rooms?room=abc12345&mode=hld' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    expect(onNavigate).toHaveBeenCalledWith('/rooms?room=abc12345&mode=hld');
  });

  it('asks before removing a saved room', () => {
    localStorage.setItem('codegrill:rooms:v1', JSON.stringify([{ roomId: 'keepme12', mode: 'dsa', title: 'Two Sum', problemSlug: 'two-sum', updatedAt: Date.now() }]));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderRooms();
    fireEvent.click(screen.getByRole('button', { name: 'Remove room' }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByText('#keepme12', { exact: false })).toBeInTheDocument();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove room' }));
    expect(screen.queryByText('#keepme12', { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove room' })).toBeNull();
  });
});

describe('Active study room', () => {
  it('runs the timer from its end time and keeps it across a reload', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { unmount } = renderRooms({ activeRoomId: 'room1234', activeMode: 'dsa', sharedProblem: 'two-sum' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Two Sum');
    fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
    act(() => { vi.advanceTimersByTime(65_000); });
    expect(screen.getByRole('button', { name: 'Pause timer' })).toHaveTextContent('43:55');
    unmount();
    act(() => { vi.advanceTimersByTime(10_000); });
    renderRooms({ activeRoomId: 'room1234', activeMode: 'dsa', sharedProblem: 'two-sum' });
    expect(screen.getByRole('button', { name: 'Pause timer' })).toHaveTextContent('43:45');
  });

  it('reveals hints in order and hides solutions and the scorecard from candidates', () => {
    localStorage.setItem('codegrill:room-profile:v1', JSON.stringify({ name: 'Cam', role: 'candidate' }));
    renderRooms({ activeRoomId: 'room5678', activeMode: 'dsa', sharedProblem: 'two-sum' });
    expect(screen.getByRole('button', { name: /Reveal target complexity/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Reveal pattern/ }));
    expect(screen.getByText('One-pass hash map')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reveal target complexity/ }));
    expect(screen.getByRole('button', { name: /hidden for candidates/ })).toBeDisabled();
    expect(screen.getByText(/scorecard is for the interviewer/)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Problem Solving & Architecture' })).toBeNull();

    fireEvent.click(screen.getAllByRole('radio', { name: 'Interviewer' })[0]);
    expect(screen.getByRole('button', { name: /Reveal solutions/ })).toBeEnabled();
    const scale = screen.getByRole('radiogroup', { name: 'Problem Solving & Architecture' });
    fireEvent.click(within(scale).getByRole('radio', { name: '4' }));
    expect(screen.getByText('Strong hire')).toBeInTheDocument();
  });

  it('saves notes and stages, and switching format keeps your notes', () => {
    renderRooms({ activeRoomId: 'room9999', activeMode: 'dsa', sharedProblem: 'two-sum' });
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'my approach: hash map' } });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    let saved = JSON.parse(localStorage.getItem('codegrill:room-state:room9999'));
    expect(saved.notes).toBe('my approach: hash map');
    expect(saved.checklist[0]).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Change exercise/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Behavioral/ }));
    saved = JSON.parse(localStorage.getItem('codegrill:room-state:room9999'));
    expect(saved.mode).toBe('behavioral');
    expect(saved.notes).toBe('my approach: hash map');
    expect(saved.promptTitle).toMatch(/Disagreement/);
    expect(saved.timerDurationSec).toBe(30 * 60);
  });
});

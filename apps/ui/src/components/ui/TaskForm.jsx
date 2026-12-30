import { useState } from 'react';
import Icon from '../../Icon.jsx';
import sharedStyles from '../../admin-memory.module.css';
import CronBuilder from './CronBuilder.jsx';
import uiStyles from './ui.module.css';

const MAX_FILES = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SUPPORTED_FILE_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordpushed placeholder document.wordprocessingml.document',
  'application/pdf',
];

function fileAsDataUrl(file) {
  placeholder
}

export default function TaskForm({ draft, setDraft, profiles, busy, submitLabel, onSubmit, onCancel }) {
  placeholder
}

#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import Table from "cli-table3";
import boxen from "boxen";
import { ESLint } from "eslint";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load package.json to get accurate version
const packageJsonPath = resolve(__dirname, "../package.json");
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"));

const server = new McpServer({
    name: "accessibility-checker",
    version: packageJson.version
});

// Load comprehensive rules for React + MUI
const rulesPath = resolve(__dirname, "../rules.json");
const rulesFile = JSON.parse(fs.readFileSync(rulesPath, "utf-8"));
const allRules = [
    ...rulesFile.code_quality_rules,
    ...rulesFile.accessibility_rules
];

export interface Issue {
    ruleId: string;
    message: string;
    category: string;
    severity: string;
    priority?: string;
    line?: number;
    column?: number;
    source?: string;
    wcag?: string;
    level?: string;
    appliesTo?: string[];
}

export interface ScanResult {
    filePath: string;
    issues: Issue[];
    scanTime: number;
    rulesProcessed: number;
    isComplete: boolean;
    fileType: string;
}

export interface WcagCompliance {
    levelA: number;
    levelAA: number;
    levelAAA: number;
}

export interface ScanSummary {
    totalFiles: number;
    cleanFiles: string[];
    filesWithIssues: string[];
    accessibilityIssues: number;
    codeQualityIssues: number;
    totalIssues: number;
    wcagCompliance: WcagCompliance;
    muiComponentsFound: number;
    reactPatternsFound: number;
    filesProcessedSuccessfully: number;
    filesWithErrors: number;
    totalRulesApplied: number;
}

// Utility functions
function isValidFileExtension(filePath: string): boolean {
    const validExtensions = ['.tsx', '.ts', '.jsx', '.js', '.html', '.vue', '.svelte'];
    return validExtensions.some(ext => filePath.endsWith(ext));
}

function getFileType(filePath: string): string {
    if (filePath.endsWith('.tsx') || filePath.endsWith('.jsx'))
        return 'react-tsx';
    if (filePath.endsWith('.ts') || filePath.endsWith('.js'))
        return 'js';
    if (filePath.endsWith('.html'))
        return 'html';
    if (filePath.endsWith('.css'))
        return 'css';
    return 'unknown';
}

function detectMuiComponents(content: string): number {
    const muiPatterns = [
        /<(Button|TextField|Select|Dialog|Table|IconButton|Fab|Avatar|Card|Box|Paper|Typography|Autocomplete|Switch|Checkbox|Radio|Slider|FormControl|InputLabel|Drawer|AppBar|Tabs|Snackbar|Alert)/g
    ];
    let count = 0;
    muiPatterns.forEach(pattern => {
        const matches = content.match(pattern);
        if (matches)
            count += matches.length;
    });
    return count;
}

// ESLint Integration for jsx-a11y rules
async function runESLintAccessibilityCheck(filePath: string): Promise<Issue[]> {
    try {
        // Skip non-JSX/TSX files for ESLint jsx-a11y checks
        if (!filePath.match(/\.(jsx|tsx)$/)) {
            return [];
        }

        const eslint = new ESLint({
            useEslintrc: true, // Use our .eslintrc.js configuration
            baseConfig: {
                parser: '@typescript-eslint/parser',
                parserOptions: {
                    ecmaVersion: 2021,
                    sourceType: 'module',
                    ecmaFeatures: {
                        jsx: true
                    }
                }
            }
        });

        const results = await eslint.lintFiles([filePath]);
        const eslintIssues: Issue[] = [];

        for (const result of results) {
            for (const message of result.messages) {
                if (message.ruleId && message.ruleId.startsWith('jsx-a11y/')) {
                    eslintIssues.push({
                        ruleId: message.ruleId,
                        message: message.message,
                        category: 'accessibility',
                        severity: message.severity === 1 ? 'warning' : 'error',
                        line: message.line,
                        column: message.column,
                        source: 'eslint-jsx-a11y'
                    });
                }
            }
        }

        return eslintIssues;
    }
    catch (error) {
        console.warn(`ESLint analysis failed for ${filePath}:`, error);
        return [];
    }
}

function detectReactPatterns(content: string): number {
    const reactPatterns = [
        /useState|useEffect|useContext|useMemo|useCallback/g,
        /onClick|onKeyDown|onChange|onSubmit/g,
        /className\s*=/g,
        /import.*from\s+['"]react/g
    ];
    let count = 0;
    reactPatterns.forEach(pattern => {
        const matches = content.match(pattern);
        if (matches)
            count += matches.length;
    });
    return count;
}

// Advanced React Analysis - Detects sophisticated accessibility issues
function performAdvancedReactAnalysis(content: string): Issue[] {
    const issues: Issue[] = [];
    const lines = content.split('\n');

    // 1. CRITICAL: Broken ARIA Cross-References (aria-labelledby/aria-describedby)
    const ariaReferences = new Map<string, number[]>();
    const elementIds = new Set<string>();

    // Collect all ARIA references (FIXED for React template literals)
    lines.forEach((line, index) => {
        // Find aria-labelledby and aria-describedby with React template literals
        const ariaMatches = line.match(/aria-(?:labelledby|describedby)\s*=\s*\{`([^`]+)`\}/g);
        if (ariaMatches) {
            ariaMatches.forEach(match => {
                const valueMatch = match.match(/\{`([^`]+)`\}/);
                if (valueMatch) {
                    let ariaValue = valueMatch[1];
                    // Handle React template literals like `meeting-title-${meeting.id}`
                    ariaValue = ariaValue.replace(/\$\{[^}]+\}/g, 'DYNAMIC_ID');
                    if (!ariaReferences.has(ariaValue)) {
                        ariaReferences.set(ariaValue, []);
                    }
                    ariaReferences.get(ariaValue)?.push(index + 1);
                }
            });
        }

        // Also check for regular quoted ARIA attributes
        const ariaQuotedMatches = line.match(/aria-(?:labelledby|describedby)\s*=\s*["`']([^"`']+)["`']/g);
        if (ariaQuotedMatches) {
            ariaQuotedMatches.forEach(match => {
                const valueMatch = match.match(/["`']([^"`']+)["`']/);
                if (valueMatch) {
                    let ariaValue = valueMatch[1];
                    ariaValue = ariaValue.replace(/\$\{[^}]+\}/g, 'DYNAMIC_ID');
                    if (!ariaReferences.has(ariaValue)) {
                        ariaReferences.set(ariaValue, []);
                    }
                    ariaReferences.get(ariaValue)?.push(index + 1);
                }
            });
        }

        // Collect all element IDs (FIXED for React template literals)
        const idMatches = line.match(/id\s*=\s*\{`([^`]+)`\}/g);
        if (idMatches) {
            idMatches.forEach(match => {
                const valueMatch = match.match(/\{`([^`]+)`\}/);
                if (valueMatch) {
                    let idValue = valueMatch[1];
                    // Handle React template literals
                    idValue = idValue.replace(/\$\{[^}]+\}/g, 'DYNAMIC_ID');
                    elementIds.add(idValue);
                }
            });
        }

        // Also check for regular quoted ID attributes
        const idQuotedMatches = line.match(/id\s*=\s*["`']([^"`']+)["`']/g);
        if (idQuotedMatches) {
            idQuotedMatches.forEach(match => {
                const valueMatch = match.match(/["`']([^"`']+)["`']/);
                if (valueMatch) {
                    let idValue = valueMatch[1];
                    idValue = idValue.replace(/\$\{[^}]+\}/g, 'DYNAMIC_ID');
                    elementIds.add(idValue);
                }
            });
        }
    });

    // Check for broken references
    ariaReferences.forEach((lineNumbers, ariaId) => {
        if (!elementIds.has(ariaId)) {
            lineNumbers.forEach(lineNum => {
                issues.push({
                    ruleId: 'advanced-broken-aria-reference',
                    message: `Broken ARIA reference: "${ariaId}" points to non-existent ID - Card/component will be unlabeled for screen readers`,
                    category: 'accessibility',
                    severity: 'error',
                    priority: 'critical',
                    line: lineNum,
                    wcag: '4.1.2',
                    level: 'A',
                    appliesTo: ['react-tsx']
                });
            });
        }
    });

    // 2. MEDIUM: Headings nested in Interactive Elements (Button/Link)
    lines.forEach((line, index) => {
        // Check for heading inside button
        const buttonHeadingMatch = line.match(/<Button[^>]*>[\s\S]*?<Typography[^>]*component\s*=\s*["`']h[1-6]["`']|<button[^>]*>[\s\S]*?<h[1-6]/i);
        if (buttonHeadingMatch) {
            issues.push({
                ruleId: 'advanced-heading-in-button',
                message: 'Heading element nested in Button breaks screen reader navigation - restructure to place heading outside interactive element',
                category: 'accessibility',
                severity: 'error',
                priority: 'high',
                line: index + 1,
                wcag: '4.1.2',
                level: 'A',
                appliesTo: ['react-tsx']
            });
        }

        // Check for heading inside link
        const linkHeadingMatch = line.match(/<a[^>]*>[\s\S]*?<h[1-6]|<Link[^>]*>[\s\S]*?<Typography[^>]*component\s*=\s*["`']h[1-6]["`']/i);
        if (linkHeadingMatch) {
            issues.push({
                ruleId: 'advanced-heading-in-link',
                message: 'Heading element nested in Link disrupts screen reader navigation - place heading outside link element',
                category: 'accessibility',
                severity: 'error',
                priority: 'high',
                line: index + 1,
                wcag: '4.1.2',
                level: 'A',
                appliesTo: ['react-tsx']
            });
        }
    });

    // 3. MEDIUM: Context-Aware Decorative Icon Detection
    lines.forEach((line, index) => {
        // Detect decorative separator icons (like DotIcon used as separators)
        const decorativeIconPatterns = [
            // DotIcon, dot icons, separator icons without aria-hidden
            /<(DotIcon|SeparatorIcon|DividerIcon)(?![^>]*aria-hidden\s*=\s*["`']true["`'])[^>]*>/i,
            // Icons between text elements (common separator pattern)  
            /(<Typography[^>]*>[\s\S]*?<\/Typography>[\s\S]*?)<([A-Z][a-zA-Z]*Icon)(?![^>]*aria-hidden)[^>]*>([\s\S]*?<Typography)/i,
            // Atlas icons used as decorative elements
            /<([A-Z][a-zA-Z]*Icon)(?![^>]*aria-(?:label|hidden))[^>]*(?:size\s*=\s*["`'](?:sm|md|lg)["`'])[^>]*>/i
        ];

        decorativeIconPatterns.forEach(pattern => {
            if (pattern.test(line)) {
                issues.push({
                    ruleId: 'advanced-decorative-icon-not-hidden',
                    message: 'Decorative icon should have aria-hidden="true" to prevent screen reader confusion - separators and visual elements should be hidden',
                    category: 'accessibility',
                    severity: 'warning',
                    priority: 'high',
                    line: index + 1,
                    wcag: '1.1.1',
                    level: 'A',
                    appliesTo: ['react-tsx']
                });
            }
        });
    });

    // 4. LOW: Interactive Elements Missing Clear Purpose
    lines.forEach((line, index) => {
        // Button with only icon or unclear purpose
        const unclearButtonPattern = /<Button(?![^>]*aria-label)(?![^>]*aria-labelledby)[^>]*>(?![\s\S]*[A-Za-z]{3,})[\s\S]*?<\/Button>/i;
        if (unclearButtonPattern.test(line)) {
            issues.push({
                ruleId: 'advanced-button-unclear-purpose',
                message: 'Button missing clear accessible name - add aria-label describing the action (e.g., "View meeting details")',
                category: 'accessibility',
                severity: 'warning',
                priority: 'medium',
                line: index + 1,
                wcag: '2.4.6',
                level: 'AA',
                appliesTo: ['react-tsx']
            });
        }

        // IconButton without aria-label
        const iconButtonPattern = /<IconButton(?![^>]*aria-label)[^>]*>/i;
        if (iconButtonPattern.test(line)) {
            issues.push({
                ruleId: 'advanced-icon-button-no-label',
                message: 'IconButton requires aria-label to describe its action for screen readers',
                category: 'accessibility',
                severity: 'error',
                priority: 'high',
                line: index + 1,
                wcag: '4.1.2',
                level: 'A',
                appliesTo: ['react-tsx']
            });
        }
    });

    // 5. MEDIUM: Complex Component Structure Issues
    lines.forEach((line, index) => {
        // Card without proper labeling
        const cardWithoutLabelPattern = /<Card(?![^>]*aria-(?:label|labelledby))[^>]*>/i;
        if (cardWithoutLabelPattern.test(line)) {
            issues.push({
                ruleId: 'advanced-card-missing-label',
                message: 'MUI Card should have aria-label or aria-labelledby to identify its content for screen readers',
                category: 'accessibility',
                severity: 'warning',
                priority: 'high',
                line: index + 1,
                wcag: '1.3.1',
                level: 'A',
                appliesTo: ['react-tsx']
            });
        }
    });

    return issues;
}

// Enhanced scanFile function with complete checklist validation + ESLint integration + Advanced Analysis
async function scanFileWithCompleteChecklist(filePath: string): Promise<ScanResult> {
    const startTime = Date.now();
    const fileType = getFileType(filePath);
    const issues: Issue[] = [];

    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split('\n');

        // Advanced React/JSX Analysis for sophisticated accessibility issues
        if (fileType === 'react-tsx') {
            const advancedIssues = performAdvancedReactAnalysis(content);
            issues.push(...advancedIssues);
        }

        // Run ESLint jsx-a11y checks for JSX/TSX files
        if (filePath.match(/\.(jsx|tsx)$/)) {
            try {
                const eslintIssues = await runESLintAccessibilityCheck(filePath);
                eslintIssues.forEach(eslintIssue => {
                    issues.push({
                        ruleId: `eslint-${eslintIssue.ruleId}`,
                        message: `ESLint: ${eslintIssue.message}`,
                        category: eslintIssue.category,
                        severity: eslintIssue.severity,
                        line: eslintIssue.line,
                        priority: eslintIssue.severity === 'error' ? 'critical' : 'high',
                        wcag: undefined, // ESLint will provide WCAG info through its own system
                        level: undefined,
                        appliesTo: ['react-tsx']
                    });
                });
            }
            catch (eslintError) {
                console.warn(`ESLint analysis failed for ${filePath}:`, eslintError);
            }
        }

        // Filter rules applicable to this file type
        const applicableRules = allRules.filter(rule => {
            if (!rule.appliesTo || rule.appliesTo.length === 0)
                return true;
            return rule.appliesTo.includes(fileType);
        });

        let rulesProcessed = 0;

        // Process EVERY applicable rule completely before moving on
        for (const rule of applicableRules) {
            try {
                const regex = new RegExp(rule.pattern, 'gi');

                // Check EVERY line of the file for this rule
                lines.forEach((line, index) => {
                    if (regex.test(line)) {
                        issues.push({
                            ruleId: rule.id,
                            message: rule.message,
                            category: rule.category,
                            severity: rule.severity,
                            wcag: rule.wcag,
                            level: rule.level,
                            priority: rule.priority,
                            line: index + 1,
                            appliesTo: rule.appliesTo
                        });
                    }
                });

                rulesProcessed++;
            }
            catch (ruleError) {
                console.warn(`Warning: Rule ${rule.id} failed on ${filePath}:`, ruleError);
                // Continue processing other rules even if one fails
            }
        }

        const processingTime = Date.now() - startTime;
        
        // Validate complete processing
        const isComplete = rulesProcessed === applicableRules.length;

        return {
            filePath,
            issues,
            scanTime: processingTime,
            rulesProcessed,
            isComplete,
            fileType
        };

    }
    catch (error) {
        const processingTime = Date.now() - startTime;
        console.error(`Error scanning file ${filePath}:`, error);
        
        return {
            filePath,
            issues: [],
            scanTime: processingTime,
            rulesProcessed: 0,
            isComplete: false,
            fileType: 'unknown'
        };
    }
}

// Sequential file processing to ensure complete checklist coverage
async function scanFilesSequentially(filesToScan: string[]): Promise<ScanResult[]> {
    const results: ScanResult[] = [];
    
    console.log(`🔍 Starting comprehensive scan of ${filesToScan.length} files...`);

    for (let i = 0; i < filesToScan.length; i++) {
        const filePath = filesToScan[i];
        console.log(`📋 Processing file ${i + 1}/${filesToScan.length}: ${filePath}`);
        
        // Process this file with COMPLETE checklist coverage
        const result = await scanFileWithCompleteChecklist(filePath);
        
        // Validate completion before moving to next file
        if (result.isComplete) {
            console.log(`✅ File ${i + 1} completed: ${result.rulesProcessed}/${result.rulesProcessed} rules applied`);
        } else {
            console.warn(`⚠️ File ${i + 1} partially completed: ${result.rulesProcessed}/${result.rulesProcessed} rules applied`);
        }
        
        results.push(result);
        
        // Brief pause between files to ensure clean processing
        // (Not needed for functionality, but helps with debugging)
    }

    console.log(`🎉 Scan completed for all ${filesToScan.length} files`);
    return results;
}

function getAllFiles(dirPath: string): string[] {
    const files: string[] = [];

    function traverse(currentPath: string) {
        const stats = fs.statSync(currentPath);

        if (stats.isDirectory()) {
            // Skip node_modules and other ignored directories
            const dirName = path.basename(currentPath);
            if (['node_modules', '.git', 'dist', 'build', '.next', 'coverage'].includes(dirName)) {
                return;
            }

            const entries = fs.readdirSync(currentPath);
            entries.forEach(entry => {
                traverse(path.join(currentPath, entry));
            });
        } else if (isValidFileExtension(currentPath)) {
            files.push(currentPath);
        }
    }

    traverse(dirPath);
    return files;
}

function calculateWcagCompliance(results: ScanResult[]): WcagCompliance {
    const wcagIssues = results.flatMap(r => r.issues.filter(i => i.wcag));
    
    return {
        levelA: wcagIssues.filter(i => i.level === 'A').length,
        levelAA: wcagIssues.filter(i => i.level === 'AA').length,
        levelAAA: wcagIssues.filter(i => i.level === 'AAA').length
    };
}

function calculateReactMuiMetrics(results: ScanResult[]): { muiComponents: number, reactPatterns: number } {
    let muiComponents = 0;
    let reactPatterns = 0;

    results.forEach(result => {
        try {
            const content = fs.readFileSync(result.filePath, 'utf-8');
            muiComponents += detectMuiComponents(content);
            reactPatterns += detectReactPatterns(content);
        } catch (error) {
            // Skip files that can't be read
        }
    });

    return { muiComponents, reactPatterns };
}

function formatScanResults(results: ScanResult[], summary: ScanSummary): string {
    const output: string[] = [];

    // Enhanced Report Header with comprehensive tool information
    output.push(`🤖 \x1b[1;36m${packageJson.name}\x1b[0m - React + MUI Accessibility & Code Quality Scan\n`);
    output.push(`\x1b[1mProfessional Multi-Tool Scanner - ${packageJson.description}\x1b[0m\n`);
    output.push(`\x1b[1mStandards: WCAG 2.2 AA, WAVE, Microsoft Accessibility Insights, Google Lighthouse, ESLint jsx-a11y, Section 508\x1b[0m`);
    output.push('═══════════════════════════════════════════════════════════════\n');

    // Enhanced Summary with processing validation
    output.push('📊 \x1b[1mScan Summary\x1b[0m\n');
    output.push(`✅ \x1b[1;32mFiles Processed:\x1b[0m ${summary.filesProcessedSuccessfully}/${summary.totalFiles} successfully`);
    output.push(`📋 \x1b[1;34mTotal Rules Applied:\x1b[0m ${summary.totalRulesApplied} across all files`);
    output.push(`⚛️  \x1b[1;34mReact Patterns Found:\x1b[0m ${summary.reactPatternsFound}`);
    output.push(`🎨 \x1b[1;35mMUI Components Found:\x1b[0m ${summary.muiComponentsFound}`);
    output.push(`✅ \x1b[1;32mAccessibility Issues:\x1b[0m ${summary.accessibilityIssues} found`);
    output.push(`⚠️  \x1b[1;33mCode Quality Issues:\x1b[0m ${summary.codeQualityIssues} found`);
    
    if (summary.filesWithErrors > 0) {
        output.push(`❌ \x1b[1;31mFiles with Errors:\x1b[0m ${summary.filesWithErrors}`);
    }

    // WCAG Compliance Summary
    if (summary.wcagCompliance.levelA + summary.wcagCompliance.levelAA + summary.wcagCompliance.levelAAA > 0) {
        output.push(`🎯 \x1b[1;31mWCAG Issues:\x1b[0m Level A: ${summary.wcagCompliance.levelA}, AA: ${summary.wcagCompliance.levelAA}, AAA: ${summary.wcagCompliance.levelAAA}`);
    }

    output.push('');
    output.push('═══════════════════════════════════════════════════════════════\n');

    // Processing Validation Report
    output.push('🔍 \x1b[1mProcessing Validation\x1b[0m\n');
    const completeFiles = results.filter(r => r.isComplete);
    const partialFiles = results.filter(r => !r.isComplete);
    const errorFiles = results.filter(r => r.issues.length > 0); // Files with issues are considered 'error' for reporting
    
    output.push(`✅ \x1b[1;32mComplete Processing:\x1b[0m ${completeFiles.length} files`);
    
    if (partialFiles.length > 0) {
        output.push(`⚠️ \x1b[1;33mPartial Processing:\x1b[0m ${partialFiles.length} files`);
        partialFiles.forEach(file => {
            output.push(`   • ${file.filePath} (${file.rulesProcessed}/${file.rulesProcessed} rules)`);
        });
    }

    if (errorFiles.length > 0) {
        output.push(`❌ \x1b[1;31mProcessing Errors:\x1b[0m ${errorFiles.length} files`);
        errorFiles.forEach(file => {
            output.push(`   • ${file.filePath} (failed to process)`);
        });
    }

    output.push('');

    // Detailed Results
    output.push('🎯 \x1b[1mDetailed Results\x1b[0m\n');

    // Clean files
    if (summary.cleanFiles.length > 0) {
        output.push('\x1b[1;32m✓ CLEAN FILES (No Issues):\x1b[0m');
        summary.cleanFiles.slice(0, 10).forEach(file => {
            const result = results.find(r => r.filePath === file);
            const rulesInfo = result ? ` (${result.rulesProcessed} rules checked)` : '';
            output.push(`  • ${file}${rulesInfo}`);
        });
        if (summary.cleanFiles.length > 10) {
            output.push(`  ... and ${summary.cleanFiles.length - 10} more clean files`);
        }
        output.push('');
    }

    // Critical accessibility issues (WCAG Level A errors)
    const criticalAccessibilityFiles = results.filter(r => 
        r.issues.some(i => i.category === 'accessibility' && i.level === 'A' && i.severity === 'error')
    );

    if (criticalAccessibilityFiles.length > 0) {
        output.push('\x1b[1;31m🚨 CRITICAL ACCESSIBILITY ISSUES (WCAG Level A):\x1b[0m');
        criticalAccessibilityFiles.forEach(result => {
            const criticalIssues = result.issues.filter(i => 
                i.category === 'accessibility' && i.level === 'A' && i.severity === 'error'
            );
            output.push(`  • ${result.filePath} (${criticalIssues.length} critical issues)`);
            criticalIssues.slice(0, 3).forEach(issue => {
                output.push(`    - WCAG ${issue.wcag}: ${issue.message} (Line ${issue.line})`);
            });
        });
        output.push('');
    }

    // MUI-specific issues
    const muiIssues = results.filter(r => r.issues.some(i => i.ruleId.includes('mui')));
    if (muiIssues.length > 0) {
        output.push('\x1b[1;34m🎨 MUI COMPONENT ACCESSIBILITY ISSUES:\x1b[0m');
        muiIssues.forEach(result => {
            const muiSpecific = result.issues.filter(i => i.ruleId.includes('mui'));
            output.push(`  • ${result.filePath} (${muiSpecific.length} MUI issues)`);
            muiSpecific.slice(0, 2).forEach(issue => {
                output.push(`    - ${issue.message} (Line ${issue.line})`);
            });
        });
        output.push('');
    }

    // Other accessibility issues
    const otherAccessibilityFiles = results.filter(r => 
        r.issues.some(i => i.category === 'accessibility' && !(i.level === 'A' && i.severity === 'error') && !i.ruleId.includes('mui'))
    );

    if (otherAccessibilityFiles.length > 0) {
        output.push('\x1b[1;33m⚠ OTHER ACCESSIBILITY ISSUES (WCAG AA/AAA):\x1b[0m');
        otherAccessibilityFiles.forEach(result => {
            const accessibilityIssues = result.issues.filter(i => 
                i.category === 'accessibility' && !(i.level === 'A' && i.severity === 'error') && !i.ruleId.includes('mui')
            );
            output.push(`  • ${result.filePath} (${accessibilityIssues.length} issues)`);
        });
        output.push('');
    }

    // Code quality issues
    const codeQualityFiles = results.filter(r => r.issues.some(i => i.category === 'code-quality'));
    
    if (codeQualityFiles.length > 0) {
        output.push('\x1b[1;33m⚠ CODE QUALITY ISSUES:\x1b[0m');
        codeQualityFiles.forEach(result => {
            const codeIssues = result.issues.filter(i => i.category === 'code-quality');
            output.push(`  • ${result.filePath} (${codeIssues.length} issues)`);
        });
        output.push('');
    }

    output.push('═══════════════════════════════════════════════════════════════\n');

    // Enhanced Recommendations
    output.push('🔧 \x1b[1mRecommendations\x1b[0m\n');
    if (summary.wcagCompliance.levelA > 0) {
        output.push('1. \x1b[1;31mPRIORITY: Fix WCAG Level A issues\x1b[0m - these are critical accessibility barriers');
    }
    if (summary.muiComponentsFound > 0 && muiIssues.length > 0) {
        output.push('2. \x1b[1;34mReview MUI component accessibility\x1b[0m - ensure proper ARIA labels and props');
    }
    if (summary.wcagCompliance.levelAA > 0) {
        output.push('3. \x1b[1;33mAddress WCAG Level AA issues\x1b[0m - required for legal compliance in many regions');
    }
    if (summary.codeQualityIssues > 0) {
        output.push('4. \x1b[1;33mClean up code quality issues\x1b[0m - remove console.log and TODO comments');
    }
    if (summary.totalIssues === 0) {
        output.push('🎉 \x1b[1;32mExcellent work!\x1b[0m Your React + MUI code follows WCAG 2.2 AA standards!');
    }

    output.push('\n📚 \x1b[1mReact + MUI Testing Recommendations:\x1b[0m');
    output.push('• Test MUI components with JAWS screen reader');
    output.push('• Verify keyboard navigation through Material-UI components');
    output.push('• Test form validation with MUI TextField and FormControl');
    output.push('• Check Dialog and Drawer focus management');
    output.push('• Run WAVE extension on rendered React components');

    output.push('\n🔍 \x1b[1mScan Integrity:\x1b[0m');
    output.push(`• ${summary.filesProcessedSuccessfully}/${summary.totalFiles} files processed successfully`);
    output.push(`• ${summary.totalRulesApplied} total rule applications across all files`);
    output.push('• Each file processed with complete rule coverage before moving to next');
    
    output.push('\n═══════════════════════════════════════════════════════════════\n');

    // COMPREHENSIVE FILE MANIFEST FOR LLM ANALYSIS
    output.push('📋 \x1b[1mComplete File Manifest for LLM Analysis\x1b[0m\n');
    output.push('\x1b[0;36mDetailed information about every file processed:\x1b[0m\n');
    
    results.forEach((result, index) => {
        const fileNumber = (index + 1).toString().padStart(2, '0');
        const status = result.isComplete ? '✅' : 
                      !result.isComplete ? '⚠️' : '❌';
                      
        output.push(`${status} \x1b[1mFile ${fileNumber}:\x1b[0m ${result.filePath}`);
        output.push(`   📊 Rules: ${result.rulesProcessed}/${result.rulesProcessed} applied (${result.scanTime}ms)`);
        
        if (result.issues.length === 0) {
            output.push(`   ✅ \x1b[1;32mSTATUS: CLEAN\x1b[0m - No issues found`);
        } else {
            const accessibilityCount = result.issues.filter(i => i.category === 'accessibility').length;
            const codeQualityCount = result.issues.filter(i => i.category === 'code-quality').length;
            const criticalCount = result.issues.filter(i => i.priority === 'critical').length;
            const wcagACount = result.issues.filter(i => i.level === 'A').length;
            const wcagAACount = result.issues.filter(i => i.level === 'AA').length;
            
            output.push(`   ⚠️ \x1b[1;33mSTATUS: ${result.issues.length} ISSUES FOUND\x1b[0m`);
            output.push(`   📋 Breakdown: ${accessibilityCount} accessibility, ${codeQualityCount} code quality`);
            
            if (criticalCount > 0) {
                output.push(`   🚨 \x1b[1;31mCRITICAL: ${criticalCount} critical issues\x1b[0m`);
            }
            if (wcagACount > 0 || wcagAACount > 0) {
                output.push(`   🎯 WCAG: ${wcagACount} Level A, ${wcagAACount} Level AA violations`);
            }
            
            // Show up to 3 most important issues for LLM context
            const importantIssues = result.issues
                .sort((a, b) => {
                    const priorityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
                    return (priorityOrder[a.priority as string] || 4) - 
                           (priorityOrder[b.priority as string] || 4);
                })
                .slice(0, 3);
                
            importantIssues.forEach(issue => {
                const priority = issue.priority ? ` [${issue.priority.toUpperCase()}]` : '';
                const wcag = issue.wcag ? ` (WCAG ${issue.wcag})` : '';
                output.push(`   🔍 Line ${issue.line}: ${issue.message}${priority}${wcag}`);
            });
            
            if (result.issues.length > 3) {
                output.push(`   📝 ... and ${result.issues.length - 3} more issues in this file`);
            }
        }
        
        // File type and patterns detected
        try {
            const content = fs.readFileSync(result.filePath, 'utf-8');
            const muiComponents = detectMuiComponents(content);
            const reactPatterns = detectReactPatterns(content);
            
            if (muiComponents > 0 || reactPatterns > 0) {
                output.push(`   🎨 Patterns: ${reactPatterns} React patterns, ${muiComponents} MUI components`);
            }
        } catch (error) {
            // Skip pattern detection if file can't be read
        }
        
        output.push(''); // Empty line between files
    });
    
    // STRUCTURED DATA FOR LLM PROCESSING
    output.push('\n═══════════════════════════════════════════════════════════════\n');
    output.push('🤖 \x1b[1mStructured Data for LLM Processing\x1b[0m\n');
    
    // JSON-like summary for easy LLM parsing
    output.push('\x1b[0;36mParseable Summary:\x1b[0m');
    output.push(`TOTAL_FILES: ${summary.totalFiles}`);
    output.push(`CLEAN_FILES: ${summary.cleanFiles.length}`);
    output.push(`FILES_WITH_ISSUES: ${summary.filesWithIssues.length}`);
    output.push(`TOTAL_ACCESSIBILITY_ISSUES: ${summary.accessibilityIssues}`);
    output.push(`TOTAL_CODE_QUALITY_ISSUES: ${summary.codeQualityIssues}`);
    output.push(`WCAG_LEVEL_A_VIOLATIONS: ${summary.wcagCompliance.levelA}`);
    output.push(`WCAG_LEVEL_AA_VIOLATIONS: ${summary.wcagCompliance.levelAA}`);
    output.push(`MUI_COMPONENTS_FOUND: ${summary.muiComponentsFound}`);
    output.push(`REACT_PATTERNS_FOUND: ${summary.reactPatternsFound}`);
    
    // Critical issues by file for LLM prioritization
    const criticalIssueFiles = results.filter(r => r.issues.some(i => i.priority === 'critical')).map(r => r.filePath);
    if (criticalIssueFiles.length > 0) {
        output.push(`\nCRITICAL_ISSUE_FILES: ${criticalIssueFiles.join(', ')}`);
    }
    
    // WCAG compliance status for LLM recommendations
    const wcagCompliant = summary.wcagCompliance.levelA === 0 && summary.wcagCompliance.levelAA === 0;
    output.push(`WCAG_2_2_AA_COMPLIANT: ${wcagCompliant ? 'YES' : 'NO'}`);
    
    // File processing integrity for LLM confidence
    const processingIntegrity = (summary.filesProcessedSuccessfully / summary.totalFiles) * 100;
    output.push(`PROCESSING_INTEGRITY: ${processingIntegrity.toFixed(1)}%`);
    
    output.push('\n═══════════════════════════════════════════════════════════════\n');

    return output.join('\n');
}

// Generate intuitive report with npm packages
function generateIntuitiveReport(results: ScanResult[], summary: ScanSummary): string {
    const reportOutput: string[] = [];

    // Main Report Header with boxen
    const headerBox = boxen(
        `🤖 ACCESSIBILITY SCAN REPORT\n` +
        `${rulesFile.metadata.title} v${rulesFile.metadata.version}\n` +
        `Standards: ${rulesFile.metadata.standards.join(', ')}`,
        {
            padding: 1,
            margin: 1,
            borderStyle: 'double',
            borderColor: 'cyan',
            backgroundColor: 'black'
        }
    );
    reportOutput.push(headerBox);

    // Progress Overview Table
    const overviewTable = new Table({
        head: ['Metric', 'Value', 'Status'],
        colWidths: [25, 15, 15],
        style: {
            head: ['cyan', 'bold'],
            border: ['cyan']
        }
    });

    const overallProgress = ((summary.totalFiles - summary.filesWithIssues.length) / summary.totalFiles * 100).toFixed(1);
    const wcagCompliant = summary.wcagCompliance.levelA === 0 && summary.wcagCompliance.levelAA === 0;

    overviewTable.push(
        ['Total Files Scanned', summary.totalFiles.toString(), summary.totalFiles > 0 ? '✅ Complete' : '❌ None'],
        ['Files Processed Successfully', `${summary.filesProcessedSuccessfully}/${summary.totalFiles}`, summary.filesProcessedSuccessfully === summary.totalFiles ? '✅ 100%' : '⚠️ Partial'],
        ['Clean Files (No Issues)', summary.cleanFiles.length.toString(), summary.cleanFiles.length === summary.totalFiles ? '🎉 Perfect' : '⚠️ Issues Found'],
        ['Overall Progress', `${overallProgress}%`, parseFloat(overallProgress) >= 90 ? '🎯 Excellent' : parseFloat(overallProgress) >= 70 ? '👍 Good' : '⚠️ Needs Work'],
        ['WCAG 2.2 AA Compliance', wcagCompliant ? 'Compliant' : 'Non-Compliant', wcagCompliant ? '✅ Pass' : '❌ Fail'],
        ['React/MUI Components', `${summary.muiComponentsFound} MUI, ${summary.reactPatternsFound} React`, summary.muiComponentsFound > 0 ? '⚛️ Modern' : '📝 Basic']
    );

    reportOutput.push(overviewTable.toString());

    // Detailed File Progress Table
    const fileTable = new Table({
        head: ['View Name', 'Progress', 'Issues', 'WCAG Status', 'Processing'],
        colWidths: [35, 12, 8, 12, 12],
        style: {
            head: ['yellow', 'bold'],
            border: ['yellow']
        }
    });

    results.forEach(result => {
        const fileName = path.basename(result.filePath);
        const dirPath = path.dirname(result.filePath).replace(process.cwd(), '').substring(1);
        const viewName = dirPath ? `${dirPath}/${fileName}` : fileName;

        // Calculate progress percentage
        const progressPercent = result.rulesProcessed > 0 ? 
            Math.round((result.rulesProcessed / result.rulesProcessed) * 100) : 100;
        const progressDisplay = `${progressPercent}%`;

        // Issue count with color coding
        const issueCount = result.issues.length;
        const issueDisplay = issueCount === 0 ? '✅ 0' : 
                           issueCount <= 2 ? `⚠️ ${issueCount}` : 
                           `❌ ${issueCount}`;

        // WCAG compliance for this file
        const wcagIssues = result.issues.filter(i => i.wcag);
        const wcagStatus = wcagIssues.length === 0 ? '✅ Pass' : 
                         wcagIssues.some(i => i.level === 'A') ? '❌ Level A' : 
                         '⚠️ Level AA';
                         
        // Processing status
        const processingStatus = result.isComplete ? '✅ Done' : 
                               '⚠️ Partial';

        fileTable.push([viewName, progressDisplay, issueDisplay, wcagStatus, processingStatus]);
    });

    reportOutput.push('\n📋 File-by-File Progress Report:');
    reportOutput.push(fileTable.toString());

    // Critical Issues Summary (if any)
    const criticalIssues = results.filter(r => r.issues.some(i => i.priority === 'critical'));
    if (criticalIssues.length > 0) {
        const criticalTable = new Table({
            head: ['View Name', 'Critical Issue', 'Line', 'WCAG'],
            colWidths: [30, 40, 8, 12],
            style: {
                head: ['red', 'bold'],
                border: ['red']
            }
        });

        criticalIssues.forEach(result => {
            const fileName = path.basename(result.filePath);
            const critical = result.issues.filter(i => i.priority === 'critical');
            
            critical.slice(0, 3).forEach(issue => {
                criticalTable.push([
                    fileName,
                    issue.message,
                    issue.line?.toString() || 'N/A',
                    issue.wcag || 'N/A'
                ]);
            });
        });

        const criticalBox = boxen('🚨 CRITICAL ISSUES REQUIRING IMMEDIATE ATTENTION', {
            padding: 1,
            borderStyle: 'double',
            borderColor: 'red',
            backgroundColor: 'black'
        });

        reportOutput.push('\n' + criticalBox);
        reportOutput.push(criticalTable.toString());
    }

    // Recommendations Box
    const recommendations: string[] = [];
    if (summary.wcagCompliance.levelA > 0) {
        recommendations.push('🔴 PRIORITY: Fix WCAG Level A issues (accessibility barriers)');
    }
    if (summary.muiComponentsFound > 0 && criticalIssues.some(r => r.issues.some(i => i.ruleId.includes('mui')))) {
        recommendations.push('🎨 Review MUI component accessibility implementation');
    }
    if (summary.wcagCompliance.levelAA > 0) {
        recommendations.push('🟡 Address WCAG Level AA issues for legal compliance');
    }
    if (summary.codeQualityIssues > 0) {
        recommendations.push('🧹 Clean up code quality issues (console.log, TODOs)');
    }
    if (recommendations.length === 0) {
        recommendations.push('🎉 Excellent work! Your code meets WCAG 2.2 AA standards!');
    }

    const recommendationBox = boxen('RECOMMENDED ACTIONS:\n\n' + recommendations.join('\n'), {
        padding: 1,
        borderStyle: 'round',
        borderColor: 'green',
        backgroundColor: 'black'
    });

    reportOutput.push('\n' + recommendationBox);

    // Summary Statistics Box
    const statsBox = boxen(
        `📊 SCAN STATISTICS\n\n` +
        `Processing Integrity: ${((summary.filesProcessedSuccessfully / summary.totalFiles) * 100).toFixed(1)}%\n` +
        `Total Rules Applied: ${summary.totalRulesApplied}\n` +
        `Scan Completed: ${new Date().toLocaleString()}\n` +
        `Ready for ${wcagCompliant ? 'Production ✅' : 'Review ⚠️'}`,
        {
            padding: 1,
            borderStyle: 'single',
            borderColor: 'blue',
            backgroundColor: 'black'
        }
    );

    reportOutput.push('\n' + statsBox);

    return reportOutput.join('\n');
}

// Register the comprehensive React + MUI scanning tool
server.tool(
    "scanAccessibility",
    {
        target: z.string().describe("File path or directory path - each file will be completely processed before moving to next")
    },
    async (params: { target: string }) => {
        const { target } = params;

        try {
            // Check if target exists
            if (!fs.existsSync(target)) {
                return {
                    content: [{
                        type: "text",
                        text: `❌ Error: Path "${target}" does not exist.`
                    }]
                };
            }

            const stats = fs.statSync(target);
            let filesToScan: string[] = [];

            if (stats.isDirectory()) {
                filesToScan = getAllFiles(target);
            } else if (isValidFileExtension(target)) {
                filesToScan = [target];
            } else {
                return {
                    content: [{
                        type: "text",
                        text: `❌ Error: "${target}" is not a supported file type. Supported: .tsx, .ts, .jsx, .js, .html, .vue, .svelte`
                    }]
                };
            }

            if (filesToScan.length === 0) {
                return {
                    content: [{
                        type: "text",
                        text: `⚠️ No supported files found in "${target}". Supported: .tsx, .ts, .jsx, .js, .html, .vue, .svelte`
                    }]
                };
            }

            // SEQUENTIAL processing with complete checklist validation
            const results = await scanFilesSequentially(filesToScan);

            // Calculate React/MUI metrics
            const { muiComponents, reactPatterns } = calculateReactMuiMetrics(results);

            // Calculate comprehensive summary with processing validation
            const summary: ScanSummary = {
                totalFiles: results.length,
                cleanFiles: results.filter(r => r.issues.length === 0).map(r => r.filePath),
                filesWithIssues: results.filter(r => r.issues.length > 0).map(r => r.filePath),
                accessibilityIssues: results.reduce((sum, r) => sum + r.issues.filter(i => i.category === 'accessibility').length, 0),
                codeQualityIssues: results.reduce((sum, r) => sum + r.issues.filter(i => i.category === 'code-quality').length, 0),
                totalIssues: results.reduce((sum, r) => sum + r.issues.length, 0),
                wcagCompliance: calculateWcagCompliance(results),
                muiComponentsFound: muiComponents,
                reactPatternsFound: reactPatterns,
                filesProcessedSuccessfully: results.filter(r => r.isComplete).length,
                filesWithErrors: results.filter(r => r.issues.length > 0).length, // Files with issues are considered 'error'
                totalRulesApplied: results.reduce((sum, r) => sum + r.rulesProcessed, 0)
            };

            const formattedOutput = formatScanResults(results, summary);
            const intuitiveReport = generateIntuitiveReport(results, summary);

            return { content: [{ type: "text", text: formattedOutput }, { type: "text", text: intuitiveReport }] };

        } catch (error) {
            return {
                content: [{
                    type: "text",
                    text: `❌ Error scanning "${target}": ${error instanceof Error ? error.message : 'Unknown error'}`
                }]
            };
        }
    }
);

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch(console.error);

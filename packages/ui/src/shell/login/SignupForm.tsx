import type { SignupData } from '@vertesia/common';
import { Button, Input, RadioGroup, SelectBox } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { getFirebaseAuth } from '@vertesia/ui/session';
import type { User } from 'firebase/auth';
import { useEffect, useState } from 'react';

interface CompanySizeOption {
    id: number;
    label: string;
}

interface SignupFormProps {
    identity?: Pick<User, 'displayName' | 'email'>;
    /**
     * The ID token to sign up with. Given after a sign-in through the central broker, whose provider session lives on
     * the broker's origin; without it the form reads the Firebase session of this page.
     */
    idToken?: string;
    onSignup: (data: SignupData, fbToken: string) => void;
    goBack: () => void;
}

export default function SignupForm({ onSignup, goBack, identity, idToken }: SignupFormProps) {
    const { t } = useUITranslation();
    const [accountType, setAccountType] = useState<string | undefined>(undefined);
    const [companySize, setCompanySize] = useState<CompanySizeOption | undefined>(undefined);
    const [companyName, setCompanyName] = useState<string | undefined>(undefined);
    const [companyWebsite, setCompanyWebsite] = useState<string | undefined>(undefined);
    const [projectMaturity, setProjectMaturity] = useState<string | undefined>(undefined);
    const [fbUser, setFbUser] = useState<Pick<User, 'displayName' | 'email'> | undefined>(identity);

    /** The key of the message, so that it follows the language. */
    const [errorKey, setErrorKey] = useState<string>();
    const isCompany = accountType === 'company';

    const companySizeOptions: CompanySizeOption[] = [
        { id: 1, label: t('signup.size1to10') },
        { id: 11, label: t('signup.size11to100') },
        { id: 101, label: t('signup.size101to1000') },
        { id: 1001, label: t('signup.size1001to5000') },
        { id: 5001, label: t('signup.size5000plus') },
    ];

    const accountTypeOptions = [
        {
            id: 'personal',
            label: t('signup.personal'),
            description: t('signup.personalDescription'),
        },
        {
            id: 'company',
            label: t('signup.company'),
            description: t('signup.companyDescription'),
        },
    ];

    const projectMaturityOptions = [
        { id: 'testing', label: t('signup.justTesting') },
        { id: 'exploring', label: t('signup.activelyExploring') },
        { id: 'using', label: t('signup.alreadyUsing') },
        { id: 'migrating', label: t('signup.migratingLLMs') },
        { id: 'other', label: t('signup.other') },
    ];

    useEffect(() => {
        if (identity || idToken) {
            setFbUser(identity);
            return;
        }
        const user = getFirebaseAuth().currentUser;
        if (!user) {
            console.error('No user found');
            return;
        }
        setFbUser(user);
    }, [identity, idToken]);

    const isValid = () => {
        if (!accountType) {
            setErrorKey('signup.pleaseSelectAccountType');
            return false;
        }
        if (isCompany && !companyName) {
            setErrorKey('signup.pleaseEnterOrgName');
            return false;
        }

        if (isCompany && !companySize) {
            setErrorKey('signup.pleaseSelectCompanySize');
            return false;
        }

        return true;
    };

    const onSubmit = async () => {
        if (!isValid()) return;
        if (!accountType) return;

        const signupData = {
            accountType: accountType,
            companyName: companyName,
            companySize: companySize?.id,
            companyWebsite: companyWebsite,
            maturity: projectMaturity,
        };

        window.localStorage.setItem('composableSignupData', JSON.stringify(signupData));

        const fbToken = idToken ?? (await getFirebaseAuth().currentUser?.getIdToken());
        if (!fbToken) {
            console.error('No firebase token found');
            return;
        }

        onSignup(signupData, fbToken);
    };

    return (
        <div className="flex flex-col space-y-2">
            <div className="prose">
                <p className="prose text-sm text-muted pt-4">
                    {t('signup.welcomeMessage', { name: fbUser?.displayName, email: fbUser?.email })}
                </p>
                {errorKey && <div className="text-destructive">{t(errorKey)}</div>}
            </div>
            <FormItem label={t('signup.accountType')}>
                <RadioGroup
                    options={accountTypeOptions}
                    selected={accountTypeOptions.find((option) => option.id === accountType)}
                    onSelect={(option) => setAccountType(option.id)}
                />
            </FormItem>
            {isCompany && (
                <>
                    <FormItem label={t('signup.companySize')}>
                        <SelectBox
                            className="w-full border border-muted bg-muted"
                            value={companySize}
                            options={companySizeOptions}
                            onChange={setCompanySize}
                            optionLabel={(option) => option?.label}
                            placeholder={t('signup.selectCompanySize')}
                        />
                    </FormItem>
                    <FormItem label={t('signup.companyName')}>
                        <Input value={companyName} onChange={setCompanyName} type="text" required={true} />
                    </FormItem>
                    <FormItem label={t('signup.companyWebsite')}>
                        <Input value={companyWebsite} onChange={setCompanyWebsite} type="text" />
                    </FormItem>
                </>
            )}
            <FormItem label={t('signup.projectMaturity')}>
                <SelectBox
                    className="w-full border border-muted bg-muted"
                    options={projectMaturityOptions}
                    value={projectMaturityOptions.find((option) => option.id === projectMaturity)}
                    optionLabel={(option) => option?.label}
                    placeholder={t('signup.selectProjectMaturity')}
                    onChange={(option) => setProjectMaturity(option?.id)}
                />
            </FormItem>
            <div className="pt-8 flex flex-col">
                <Button variant="primary" onClick={onSubmit} size="xl">
                    <span className="text-lg">{t('signup.signUp')}</span>
                </Button>
                <Button variant="ghost" size="xl" className="mt-4" onClick={goBack}>
                    <span className="">{t('signup.wrongAccountGoBack')}</span>
                </Button>
            </div>
        </div>
    );
}

function FormItem({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col space-y-2 pt-4">
            <div className="text-sm text-muted">{label}</div>
            {children}
        </div>
    );
}

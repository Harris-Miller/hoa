import { Button } from '#ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';

const meta = { title: 'UI/Popover' };
export default meta;

export const Basic = () => (
  <Popover>
    <PopoverTrigger render={<Button variant="outline" />}>Open</PopoverTrigger>
    <PopoverContent>Popover content</PopoverContent>
  </Popover>
);

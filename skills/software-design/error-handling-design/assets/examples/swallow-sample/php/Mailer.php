<?php

final class Mailer
{
    public function send(Transport $transport, string $to): void
    {
        try {
            $transport->send($to);
        } catch (TransportException $e) {
            # nothing to do
        }
    }
}
